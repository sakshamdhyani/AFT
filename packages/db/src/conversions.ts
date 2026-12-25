import type pg from 'pg';
import { enqueueIntegrationConversions } from './integrations/index.js';
import { renderMacros, subidTime, wallTime } from '@aft/engine';
import { loadRates, toBase, type Rates } from './currency.js';
import { Rollup, type RollupDims } from './ingest.js';

/**
 * Conversion processing (docs/build/05 §2–§6): one postback or imported row in, one
 * conversion created or updated, rollups moved by the delta, offer caps counted and S2S
 * postbacks queued. Each postback runs in its own transaction under an advisory lock on
 * its subid, so concurrent postbacks for one click serialise.
 */

export interface ConversionType {
  key: string;
  name: string;
  match_values: string[];
  in_conversions: boolean;
  send_s2s: boolean;
  cap_capacity: 'increase' | 'decrease' | 'none';
  next_types: string[];
  state: 'active' | 'disabled';
}

export interface ConvContext {
  types: ConversionType[];
  /** lower-case incoming name → canonical field, e.g. clickid → subid */
  aliases: Map<string, string>;
  rates: Rates;
}

export interface PostbackInput {
  params: Record<string, string>;
  receivedAt: string;
  ip?: string | null;
  method?: string;
  query?: string;
  body?: string;
  source: 'postback' | 'import';
}

export type PostbackResult =
  'created' | 'updated' | 'duplicate' | 'unknown_status' | 'unknown_subid' | 'rejected_transition' | 'error';

export interface PostbackOutcome {
  result: PostbackResult;
  message: string;
  subid?: string;
  conversionId?: string;
  typeKey?: string;
  revenue?: number;
  s2s: number;
}

/** Canonical postback fields (05 §2). */
const CANONICAL = new Set([
  'subid',
  'status',
  'payout',
  'currency',
  'tid',
  'cost',
  'date',
  'keyword',
  'external_id',
  'creative_id',
  'ad_campaign_id',
  'source',
  'return',
]);

export async function loadConvContext(pool: pg.Pool | pg.PoolClient): Promise<ConvContext> {
  const [types, aliases, rates] = await Promise.all([
    pool.query<ConversionType>(
      `select key, name, match_values, in_conversions, send_s2s, cap_capacity::text as cap_capacity, next_types, state::text as state
       from conversion_types order by position, id`,
    ),
    pool.query<{ value: Record<string, string[] | string> | null }>(
      `select value from settings where key = 'postback.aliases'`,
    ),
    loadRates(pool),
  ]);
  const map = new Map<string, string>();
  for (const [field, names] of Object.entries(aliases.rows[0]?.value ?? {})) {
    for (const n of Array.isArray(names) ? names : [names]) {
      if (typeof n === 'string' && n.trim()) map.set(n.trim().toLowerCase(), field);
    }
  }
  return { types: types.rows, aliases: map, rates };
}

/** Applies aliases (`clickid` → `subid`); names already canonical win over aliases. */
export function normaliseParams(
  raw: Record<string, string>,
  aliases: Map<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const entries = Object.entries(raw).map(([k, v]) => [k.trim().toLowerCase(), String(v ?? '')] as const);
  for (const [k, v] of entries) if (!aliases.has(k) || CANONICAL.has(k)) out[k] ??= v;
  for (const [k, v] of entries) {
    const field = aliases.get(k);
    if (field && !CANONICAL.has(k)) out[field] ??= v;
  }
  return out;
}

/** Status → conversion type (05 §3): `<key>_status` training params first, then match values. */
export function resolveType(
  status: string,
  params: Record<string, string>,
  types: ConversionType[],
): ConversionType | null {
  const s = status.trim().toLowerCase();
  if (!s) return null;
  const active = types.filter((t) => t.state === 'active');
  for (const t of active) {
    const training = params[`${t.key}_status`];
    if (training && training.split(',').some((v) => v.trim().toLowerCase() === s)) return t;
  }
  for (const t of active) if (t.match_values.some((v) => v.toLowerCase() === s)) return t;
  return active.find((t) => t.key === s) ?? null;
}

const num = (v: string | undefined): number | null => {
  if (v === undefined || v.trim() === '') return null;
  const n = Number(v.trim().replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** `date` param: unix seconds or ms, or a date string (UTC when no zone is given). */
export function parseConvDate(v: string | undefined): Date | null {
  if (!v?.trim()) return null;
  const s = v.trim();
  if (/^\d{9,13}$/.test(s)) {
    const n = Number(s);
    return new Date(n > 1e12 ? n : n * 1000);
  }
  const iso = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(s) ? `${s.replace(' ', 'T')}Z` : s;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

interface ClickRow extends RollupDims {
  subid: string;
  created_at: Date;
  ip: string | null;
  cost: string;
  keyword: string | null;
  external_id: string | null;
  creative_id: string | null;
  ad_campaign_id: string | null;
  sub_ids: string[] | null;
  params: Record<string, string> | null;
}

interface ConvRow {
  id: string;
  created_at: Date;
  type_key: string;
  revenue: string;
  revenue_original: string;
  currency_original: string;
  cost_override: string | null;
}

/** Processes one postback in its own transaction. Never throws for bad input; DB errors do. */
export async function processPostback(
  pool: pg.Pool,
  ctx: ConvContext,
  input: PostbackInput,
  opts: { log?: boolean } = {},
): Promise<PostbackOutcome> {
  const out = await run(pool, ctx, input);
  if (opts.log !== false) await logPostback(pool, input, out);
  return out;
}

export async function logPostback(pool: pg.Pool, input: PostbackInput, out: PostbackOutcome): Promise<void> {
  await pool.query(
    `insert into postback_log (received_at, ip, method, query, body, result, message, subid, conversion_id, source)
     values ($1, $2::inet, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      input.receivedAt,
      input.ip && /^[0-9a-f:.]+$/i.test(input.ip) ? input.ip : null,
      input.method ?? (input.source === 'import' ? 'IMPORT' : 'GET'),
      (input.query ?? new URLSearchParams(input.params).toString()).slice(0, 4000),
      input.body?.slice(0, 4000) ?? null,
      out.result,
      out.message,
      out.subid ?? null,
      out.conversionId ?? null,
      input.source,
    ],
  );
}

async function run(pool: pg.Pool, ctx: ConvContext, input: PostbackInput): Promise<PostbackOutcome> {
  const p = normaliseParams(input.params, ctx.aliases);
  const subid = (p.subid ?? '').trim().toUpperCase();
  const status = (p.status ?? '').trim();
  if (!subid || !status) {
    return {
      result: 'error',
      message: `Missing ${!subid ? 'subid' : 'status'}`,
      subid: subid || undefined,
      s2s: 0,
    };
  }
  const type = resolveType(status, p, ctx.types);
  if (!type)
    return {
      result: 'unknown_status',
      message: `No conversion type matches status "${status}"`,
      subid,
      s2s: 0,
    };
  const clickAt = subidTime(subid);
  if (!clickAt) return { result: 'unknown_subid', message: 'Not an AFT subid', subid, s2s: 0 };

  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(hashtext($1))', [subid]);
    const clickRes = await client.query<ClickRow>(
      `select subid, created_at, campaign_id::text, flow_id::text, landing_id::text, offer_id::text, source_id::text,
              affiliate_network_id::text, country, host(ip) as ip, cost, keyword, external_id, creative_id, ad_campaign_id, sub_ids, params
       from clicks where subid = $1 and created_at >= $2 and created_at < $2::timestamptz + interval '1 second' for update`,
      [subid, clickAt.toISOString()],
    );
    const click = clickRes.rows[0];
    if (!click) {
      await client.query('rollback');
      return { result: 'unknown_subid', message: 'Click not found', subid, s2s: 0 };
    }
    const dims: RollupDims = {
      campaign_id: click.campaign_id,
      flow_id: click.flow_id,
      landing_id: click.landing_id,
      offer_id: click.offer_id,
      source_id: click.source_id,
      affiliate_network_id: click.affiliate_network_id,
      country: click.country?.trim() || null,
    };

    const tid = (p.tid ?? '').trim().slice(0, 200);
    const key = await client.query<{ conversion_created_at: Date; conversion_id: string }>(
      'select conversion_created_at, conversion_id::text from conversion_keys where subid = $1 and tid = $2',
      [subid, tid],
    );
    let prev: ConvRow | undefined;
    if (key.rows[0]) {
      prev = (
        await client.query<ConvRow>(
          'select id::text, created_at, type_key, revenue, revenue_original::text, currency_original, cost_override from conversions where created_at = $1 and id = $2',
          [key.rows[0].conversion_created_at, key.rows[0].conversion_id],
        )
      ).rows[0];
    }

    // A postback loaded late (after an outage or a retry) must not undo a newer one, for example
    // turn an approved sale back into a lead.
    if (prev && input.source === 'postback') {
      const newer = await client.query(
        `select 1 from postback_log where subid = $1 and conversion_id = $2 and received_at > $3
           and source = 'postback' and result in ('created', 'updated') limit 1`,
        [subid, prev.id, input.receivedAt],
      );
      if (newer.rowCount) {
        await client.query('rollback');
        return {
          result: 'duplicate',
          message: 'A newer postback for this conversion was already applied',
          subid,
          conversionId: prev.id,
          s2s: 0,
        };
      }
    }

    // Revenue (05 §4 step 3).
    const offer = click.offer_id
      ? (
          await client.query<{
            payout: string;
            payout_type: string;
            currency: string;
            payout_from_param: boolean;
            cap_timezone: string | null;
          }>(
            'select payout, payout_type, currency, payout_from_param, cap_timezone from offers where id = $1',
            [click.offer_id],
          )
        ).rows[0]
      : undefined;
    const payoutParam = num(p.payout);
    let amount: number;
    let currency: string;
    // A later postback for the same conversion that carries no payout (status-only, for example
    // lead → approved) keeps the revenue it already has instead of falling back to the offer's.
    const keepRevenue = !!prev && payoutParam === null;
    if (keepRevenue) {
      amount = Number(prev!.revenue_original);
      currency = prev!.currency_original.trim().toUpperCase();
    } else if (payoutParam !== null && (!offer || offer.payout_from_param || offer.payout_type === 'cpc')) {
      amount = payoutParam;
      currency = (p.currency || offer?.currency || ctx.rates.base).trim().toUpperCase();
    } else if (offer && offer.payout_type === 'cpa') {
      amount = Number(offer.payout);
      currency = offer.currency.trim().toUpperCase();
    } else {
      amount = 0;
      currency = ctx.rates.base;
    }
    const converted = keepRevenue ? Number(prev!.revenue) : toBase(ctx.rates, amount, currency);
    const revenue = keepRevenue ? Number(prev!.revenue) : Math.round((converted ?? amount) * 1e6) / 1e6;
    const notes: string[] = [];
    if (!keepRevenue && converted === null) notes.push(`no ${currency} rate, revenue kept unconverted`);

    // Conversion time: the `date` param, never before the click nor in the future.
    const received = new Date(input.receivedAt);
    let convAt = parseConvDate(p.date) ?? received;
    if (convAt < click.created_at) convAt = click.created_at;
    if (convAt > received) convAt = received;

    const rawParams = Object.fromEntries(Object.entries(input.params).slice(0, 100));
    const rollup = new Rollup();
    let result: PostbackResult;
    let convId: string;
    let convCreatedAt: Date;
    const prevType = prev ? ctx.types.find((t) => t.key === prev!.type_key) : undefined;

    if (!prev) {
      const ins = await client.query<{ id: string; created_at: Date }>(
        `insert into conversions (subid, click_created_at, tid, type_key, original_status, revenue, revenue_original, currency_original,
           campaign_id, flow_id, landing_id, offer_id, source_id, affiliate_network_id, country, params, source, created_at, updated_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18) returning id::text, created_at`,
        [
          subid,
          click.created_at,
          tid || null,
          type.key,
          status.slice(0, 100),
          revenue,
          amount,
          currency.slice(0, 3),
          dims.campaign_id,
          dims.flow_id,
          dims.landing_id,
          dims.offer_id,
          dims.source_id,
          dims.affiliate_network_id,
          dims.country,
          JSON.stringify(rawParams),
          input.source,
          convAt.toISOString(),
        ],
      );
      convId = ins.rows[0]!.id;
      convCreatedAt = ins.rows[0]!.created_at;
      await client.query(
        'insert into conversion_keys (subid, tid, conversion_created_at, conversion_id) values ($1, $2, $3, $4)',
        [subid, tid, convCreatedAt, convId],
      );
      rollup.addConversion(convCreatedAt, click.created_at, dims, type.key, 1, revenue);
      result = 'created';
    } else {
      convId = prev.id;
      convCreatedAt = prev.created_at;
      const prevRevenue = Number(prev.revenue);
      if (prev.type_key === type.key && Math.abs(prevRevenue - revenue) < 1e-6) {
        await client.query('rollback');
        return {
          result: 'duplicate',
          message: 'Same status and payout as before',
          subid,
          conversionId: convId,
          s2s: 0,
        };
      }
      if (
        prev.type_key !== type.key &&
        prevType?.next_types.length &&
        !prevType.next_types.includes(type.key)
      ) {
        await client.query('rollback');
        return {
          result: 'rejected_transition',
          message: `Status change ${prev.type_key} → ${type.key} is not allowed`,
          subid,
          conversionId: convId,
          s2s: 0,
        };
      }
      await client.query(
        `update conversions set type_key = $3, original_status = $4, revenue = $5, revenue_original = $6, currency_original = $7,
           params = $8, updated_at = now() where created_at = $1 and id = $2`,
        [
          convCreatedAt,
          convId,
          type.key,
          status.slice(0, 100),
          revenue,
          amount,
          currency.slice(0, 3),
          JSON.stringify(rawParams),
        ],
      );
      rollup.addConversion(convCreatedAt, click.created_at, dims, prev.type_key, -1, -prevRevenue);
      rollup.addConversion(convCreatedAt, click.created_at, dims, type.key, 1, revenue);
      result = 'updated';
    }
    const typeChanged = !prev || prev.type_key !== type.key;

    // Click fields carried by the postback (05 §4 step 5).
    const sets: string[] = [];
    const vals: unknown[] = [click.subid, click.created_at];
    for (const f of ['keyword', 'external_id', 'creative_id', 'ad_campaign_id'] as const) {
      if (p[f]?.trim()) {
        vals.push(p[f]!.trim().slice(0, 500));
        sets.push(`${f} = $${vals.length}`);
        click[f] = p[f]!.trim();
      }
    }
    const subIds = [...(click.sub_ids ?? [])];
    let subChanged = false;
    for (let i = 1; i <= 30; i++) {
      const v = p[`sub_id_${i}`];
      if (v?.trim()) {
        while (subIds.length < i) subIds.push('');
        subIds[i - 1] = v.trim().slice(0, 500);
        subChanged = true;
      }
    }
    if (subChanged) {
      vals.push(subIds);
      sets.push(`sub_ids = $${vals.length}`);
      click.sub_ids = subIds;
    }

    // Cost override from the campaign's cost model or the `cost` param.
    const camp = (
      await client.query<{ cost_model: string; cost_value: string; cost_currency: string; name: string }>(
        'select cost_model::text as cost_model, cost_value, cost_currency, name from campaigns where id = $1',
        [dims.campaign_id],
      )
    ).rows[0];
    const oldCost = Number(click.cost);
    let newCost: number | undefined;
    const costParam = num(p.cost);
    const campCost = (v: number) => toBase(ctx.rates, v, camp?.cost_currency) ?? v;
    if (costParam !== null) newCost = campCost(costParam);
    else if (camp?.cost_model === 'cpa') {
      if (type.in_conversions) newCost = campCost(Number(camp.cost_value));
      else if (prevType?.in_conversions) newCost = 0;
    } else if (camp?.cost_model === 'cps') {
      if (type.key === 'sale') newCost = campCost(Number(camp.cost_value));
      else if (prev?.type_key === 'sale') newCost = 0;
    } else if (camp?.cost_model === 'revshare') {
      newCost = (revenue * Number(camp.cost_value)) / 100;
    }
    if (newCost !== undefined) {
      newCost = Math.round(newCost * 1e6) / 1e6;
      if (Math.abs(newCost - oldCost) > 1e-9) {
        vals.push(newCost);
        sets.push(`cost = $${vals.length}`);
        rollup.addCost(click.created_at, dims, newCost - oldCost);
        click.cost = String(newCost);
      }
      await client.query('update conversions set cost_override = $3 where created_at = $1 and id = $2', [
        convCreatedAt,
        convId,
        newCost,
      ]);
    }
    if (sets.length) {
      await client.query(`update clicks set ${sets.join(', ')} where subid = $1 and created_at = $2`, vals);
    }
    await rollup.flush(client);

    // Offer daily cap counter (05 §4 step 7).
    if (offer && typeChanged && type.cap_capacity !== 'none') {
      const day = wallTime(received, offer.cap_timezone || 'UTC').day;
      await client.query(
        `insert into offer_caps (offer_id, day, count) values ($1, $2, greatest($3, 0))
         on conflict (offer_id, day) do update set count = greatest(offer_caps.count + $3, 0)`,
        [dims.offer_id, day, type.cap_capacity === 'increase' ? 1 : -1],
      );
    }

    // S2S postbacks (05 §6).
    let s2s = 0;
    if (type.send_s2s && typeChanged) {
      s2s = await enqueueS2s(client, {
        convId,
        convAt: convCreatedAt,
        type,
        status,
        revenue,
        currency: ctx.rates.base,
        tid,
        click,
        campaignName: camp?.name ?? '',
      });
    }
    // Ad platform conversion APIs (05 §7): accounts whose event map has this status.
    const sinks = typeChanged
      ? await enqueueIntegrationConversions(client, {
          convId,
          convAt: convCreatedAt,
          subid: click.subid,
          typeKey: type.key,
          campaignId: click.campaign_id,
        })
      : 0;
    await client.query('commit');
    const verb = result === 'created' ? 'Created' : `Updated from ${prev!.type_key}`;
    return {
      result,
      message: [
        `${verb}: ${type.key}, revenue ${revenue}`,
        ...notes,
        s2s ? `${s2s} S2S queued` : '',
        sinks ? `${sinks} queued for ad platforms` : '',
      ]
        .filter(Boolean)
        .join('; '),
      subid,
      conversionId: convId,
      typeKey: type.key,
      revenue,
      s2s,
    };
  } catch (err) {
    await client.query('rollback').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

interface S2sCtx {
  convId: string;
  convAt: Date;
  type: ConversionType;
  status: string;
  revenue: number;
  currency: string;
  tid: string;
  click: ClickRow;
  campaignName: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) =>
  `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;

/** Macro values for S2S URLs: click fields plus the conversion. */
export function s2sMacroValues(x: S2sCtx, statusMap: Record<string, string>): Record<string, string> {
  const c = x.click;
  const v: Record<string, string> = {
    subid: c.subid,
    status: statusMap[x.type.key] ?? x.type.key,
    original_status: x.status,
    payout: String(x.revenue),
    revenue: String(x.revenue),
    currency: x.currency,
    tid: x.tid,
    conversion_id: x.convId,
    conversion_time: stamp(x.convAt),
    conversion_timestamp: String(Math.floor(x.convAt.getTime() / 1000)),
    click_time: stamp(c.created_at),
    campaign_id: String(c.campaign_id),
    campaign_name: x.campaignName,
    offer_id: c.offer_id ? String(c.offer_id) : '',
    landing_id: c.landing_id ? String(c.landing_id) : '',
    source_id: c.source_id ? String(c.source_id) : '',
    country: c.country?.trim() ?? '',
    ip: c.ip ?? '',
    keyword: c.keyword ?? '',
    external_id: c.external_id ?? '',
    creative_id: c.creative_id ?? '',
    ad_campaign_id: c.ad_campaign_id ?? '',
    cost: String(Number(c.cost)),
  };
  (c.sub_ids ?? []).forEach((s, i) => (v[`sub_id_${i + 1}`] = s ?? ''));
  for (let i = 1; i <= 30; i++) v[`sub_id_${i}`] ??= '';
  return v;
}

async function enqueueS2s(client: pg.PoolClient, x: S2sCtx): Promise<number> {
  const targets: { target: string; url: string; method: string; map: Record<string, string> }[] = [];
  if (x.click.source_id) {
    const src = (
      await client.query<{
        url: string | null;
        method: string;
        statuses: string[];
        map: Record<string, string>;
      }>(
        `select s2s_postback_url as url, s2s_method::text as method, s2s_statuses as statuses, s2s_status_map as map
         from traffic_sources where id = $1`,
        [x.click.source_id],
      )
    ).rows[0];
    if (src?.url && src.statuses.includes(x.type.key)) {
      targets.push({
        target: `source:${x.click.source_id}`,
        url: src.url,
        method: src.method,
        map: src.map ?? {},
      });
    }
  }
  const cps = await client.query<{ id: string; url: string; method: string; map: Record<string, string> }>(
    `select id::text, url, method::text as method, status_map as map from campaign_postbacks
     where campaign_id = $1 and state = 'active' and $2 = any(statuses) order by id`,
    [x.click.campaign_id, x.type.key],
  );
  for (const r of cps.rows)
    targets.push({ target: `campaign:${r.id}`, url: r.url, method: r.method, map: r.map ?? {} });

  let n = 0;
  for (const t of targets) {
    const url = renderMacros(
      t.url,
      { values: s2sMacroValues(x, t.map), params: x.click.params ?? {}, rng: Math.random },
      'url',
    );
    const ins = await client.query(
      `insert into s2s_jobs (dedup_key, conversion_id, subid, target, url, method)
       values ($1, $2, $3, $4, $5, $6::http_method) on conflict (dedup_key) do nothing`,
      [`${x.convId}:${t.target}:${x.type.key}`, x.convId, x.click.subid, t.target, url, t.method],
    );
    n += ins.rowCount ?? 0;
  }
  return n;
}

/** Postback with retry for clicks still in the router queue (05 §4 step 2). */
export async function handlePostback(
  pool: pg.Pool,
  ctx: ConvContext,
  input: PostbackInput,
): Promise<PostbackOutcome> {
  const out = await processPostback(pool, ctx, input, { log: false });
  if (out.result === 'unknown_subid' && out.message === 'Click not found' && input.source === 'postback') {
    await pool.query(
      `insert into postback_retry (input, next_at) values ($1, now() + interval '30 seconds')`,
      [JSON.stringify(input)],
    );
    out.message = 'Click not found yet; retrying for 10 minutes';
  }
  await logPostback(pool, input, out);
  return out;
}

/** Retries postbacks whose click was not found; gives up after 10 minutes. */
export async function retryPostbacks(pool: pg.Pool): Promise<{ done: number; dropped: number }> {
  const due = await pool.query<{ id: string; input: PostbackInput; first_at: Date }>(
    `update postback_retry set attempts = attempts + 1, next_at = now() + interval '1 minute'
     where id in (select id from postback_retry where next_at <= now() order by next_at limit 100 for update skip locked)
     returning id::text, input, first_at`,
  );
  if (!due.rowCount) return { done: 0, dropped: 0 };
  const ctx = await loadConvContext(pool);
  let done = 0;
  let dropped = 0;
  for (const r of due.rows) {
    const out = await processPostback(pool, ctx, r.input, { log: false });
    const expired = Date.now() - new Date(r.first_at).getTime() > 10 * 60_000;
    if (out.result === 'unknown_subid' && !expired) continue;
    await pool.query('delete from postback_retry where id = $1', [r.id]);
    if (out.result === 'unknown_subid') {
      out.message = 'Click not found after retrying for 10 minutes';
      dropped++;
    } else {
      out.message = `${out.message} (after retry)`;
      done++;
    }
    await logPostback(pool, r.input, out);
  }
  return { done, dropped };
}
