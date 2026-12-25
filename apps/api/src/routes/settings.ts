import { isIP } from 'node:net';
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ValidationError } from '@aft/config';
import { defaultSettings } from '@aft/db';
import { mergeRanges, parseIpRule, rangeToCidrs, subtractRanges, type Range } from '@aft/engine';
import { PARAM_KEYS } from '@aft/shared';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAdmin, requireAuth } from '../auth/plugin.js';
import { isLoopback } from './domains.js';
import { loadBranding } from './auth.js';

/**
 * Settings → Main, Bot lists, System, Privacy (docs/AFT-UI-spec.md §4.16, docs/build/09 §7).
 * Values live in the `settings` table; every write bumps the config epoch so the router reloads.
 */

const bool = z.boolean();
const days = (min: number, max: number) => z.number().int().min(min).max(max);
const aliasName = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_.\-[\]]+$/, 'Letters, digits and _ . - [ ] only');

/** Every editable key with its validation. Keys not listed here cannot be written through this API. */
export const SETTING_SCHEMAS = {
  'main.lander_path': z
    .string()
    .trim()
    .regex(/^\/[A-Za-z0-9_-]{1,40}$/, 'One path segment like /lander')
    .refine((v) => !['/admin', '/_caddy', '/.well-known', '/healthz', '/readyz'].includes(v.toLowerCase()), {
      message: 'This path is reserved',
    }),
  'main.currency': z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, 'Three-letter currency code')
    .transform((v) => v.toUpperCase()),
  'main.s2s_timeout_s': z.number().int().min(1).max(60),
  'main.campaign_autosave': bool,
  'main.admin_by_ip': bool,
  'main.tracking_cookies': bool,
  'main.ignore_prefetch': bool,
  'main.param_aliases': z.partialRecord(
    z.enum(PARAM_KEYS as [string, ...string[]]),
    z.array(aliasName).max(20),
  ),
  'bots.extra_ua_list': bool,
  'bots.ip_list': bool,
  'bots.ip_files': bool,
  'bots.empty_ua_is_bot': bool,
  'bots.spam_referrers': bool,
  'bots.skip_cost': bool,
  'system.audit_retention_days': days(7, 3650),
  'system.lp_token_ttl_min': z.number().int().min(1).max(1440),
  'system.archive_retention_days': days(1, 3650),
  'system.report_display': z.enum(['tree', 'table']),
  'system.report_conversion_date': z.enum(['click', 'conversion']),
  'system.stats_enabled': bool,
  'system.stats_retention_days': days(7, 3650),
  'privacy.gdpr_mode': bool,
} as const;
export type SettingKey = keyof typeof SETTING_SCHEMAS;
const KEYS = Object.keys(SETTING_SCHEMAS) as SettingKey[];

const patchBody = z
  .object(
    Object.fromEntries(KEYS.map((k) => [k, SETTING_SCHEMAS[k].optional()])) as {
      [K in SettingKey]: z.ZodOptional<(typeof SETTING_SCHEMAS)[K]>;
    },
  )
  .strict();

export async function loadSettings(deps: AppDeps): Promise<Record<SettingKey, unknown>> {
  const defaults = defaultSettings();
  const r = await deps.pool.query<{ key: string; value: unknown }>(
    'select key, value from settings where key = any($1)',
    [KEYS],
  );
  const stored = new Map(r.rows.map((x) => [x.key, x.value]));
  return Object.fromEntries(KEYS.map((k) => [k, stored.has(k) ? stored.get(k) : defaults[k]])) as Record<
    SettingKey,
    unknown
  >;
}

function requestHostIsIp(req: FastifyRequest): boolean {
  const h = req.host.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  return !!isIP(h) && !isLoopback(h);
}

/** Bot IP list as text lines: user CIDRs merged into the fewest blocks. */
async function userRanges(deps: AppDeps): Promise<Range[]> {
  const r = await deps.pool.query<{ range: string }>(
    `select range::text from bot_ip_ranges where source = 'user' order by range`,
  );
  return r.rows.map((x) => parseIpRule(x.range)).filter((x): x is Range => !!x);
}

function parseLines(text: string, max = 100_000): { ranges: Range[]; bad: string[] } {
  const ranges: Range[] = [];
  const bad: string[] = [];
  const lines = text
    .split(/[\r\n,;]+/)
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter(Boolean);
  if (lines.length > max) throw new ValidationError(`At most ${max} lines at a time`);
  for (const l of lines) {
    const r = parseIpRule(l);
    // A range must stay inside one family; mixing would make nonsense CIDRs.
    const v4 = (x: bigint) => x >= 0xffff00000000n && x <= 0xffffffffffffn;
    if (r && v4(r[0]) === v4(r[1])) ranges.push(r);
    else bad.push(l);
  }
  return { ranges, bad };
}

async function writeUserRanges(deps: AppDeps, ranges: Range[]): Promise<number> {
  const cidrs = mergeRanges(ranges).flatMap(rangeToCidrs);
  const client = await deps.pool.connect();
  try {
    await client.query('begin');
    await client.query(`delete from bot_ip_ranges where source = 'user'`);
    for (let i = 0; i < cidrs.length; i += 5000) {
      await client.query(
        `insert into bot_ip_ranges (range, source) select unnest($1::cidr[]), 'user' on conflict (range) do nothing`,
        [cidrs.slice(i, i + 5000)],
      );
    }
    await client.query('commit');
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
  return cidrs.length;
}

/** An image as a data URL: PNG, JPEG, WebP, ICO or SVG, decoded size capped. Shown only through <img>. */
const imageDataUrl = (maxKb: number) =>
  z
    .string()
    .regex(
      /^data:image\/(png|jpeg|webp|svg\+xml|x-icon|vnd\.microsoft\.icon);base64,[A-Za-z0-9+/]+=*$/,
      'PNG, JPEG, WebP, ICO or SVG image',
    )
    .refine((v) => (v.length - v.indexOf(',') - 1) * 0.75 <= maxKb * 1024, `At most ${maxKb} KB`)
    .nullable();

const brandingBody = z
  .object({
    app_name: z.string().trim().min(1).max(40),
    primary_color: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/, 'Colour like #4cc15a')
      .transform((v) => v.toLowerCase()),
    logo: imageDataUrl(256),
    favicon: imageDataUrl(64),
  })
  .partial()
  .strict();

export const settingsRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['settings'];

  r.get('/settings/ui', { preValidation: requireAuth, schema: { tags } }, async () => {
    const v = await loadSettings(deps);
    return {
      campaign_autosave: v['main.campaign_autosave'] === true,
      report_display: v['system.report_display'] === 'table' ? 'table' : 'tree',
      report_conversion_date: v['system.report_conversion_date'] === 'click' ? 'click' : 'conversion',
    };
  });

  r.get('/settings/general', { preValidation: requireAdmin, schema: { tags } }, async () => {
    const [values, rates] = await Promise.all([
      loadSettings(deps),
      deps.pool.query<{ currency: string }>(
        'select trim(currency) as currency from exchange_rates order by 1',
      ),
    ]);
    const currencies = [...new Set(['USD', ...rates.rows.map((x) => x.currency.toUpperCase())])].sort();
    return { values, currencies, param_fields: PARAM_KEYS };
  });

  r.patch(
    '/settings/general',
    { preValidation: requireAdmin, schema: { tags, body: patchBody } },
    async (req) => {
      const body = req.body as Partial<Record<SettingKey, unknown>>;
      const before = await loadSettings(deps);
      if (body['main.admin_by_ip'] === false && before['main.admin_by_ip'] !== false && requestHostIsIp(req))
        throw new ValidationError('Open the admin through a domain first, or you would lock yourself out', {
          fields: { 'main.admin_by_ip': 'You are signed in through the IP address' },
        });
      if (body['main.currency'] !== undefined && body['main.currency'] !== 'USD') {
        const ok = await deps.pool.query('select 1 from exchange_rates where upper(trim(currency)) = $1', [
          body['main.currency'],
        ]);
        if (!ok.rowCount)
          throw new ValidationError('No exchange rate for this currency', {
            fields: { 'main.currency': 'Unknown currency' },
          });
      }
      const aliases = body['main.param_aliases'] as Record<string, string[] | undefined> | undefined;
      if (aliases) {
        const seen = new Map<string, string>();
        for (const [field, names] of Object.entries(aliases)) {
          for (const n of names ?? []) {
            const ln = n.toLowerCase();
            const other = seen.get(ln);
            if (other && other !== field)
              throw new ValidationError(`"${n}" is used for both ${other} and ${field}`, {
                fields: { 'main.param_aliases': `"${n}" is used twice` },
              });
            seen.set(ln, field);
          }
        }
        body['main.param_aliases'] = Object.fromEntries(Object.entries(aliases).filter(([, v]) => v?.length));
      }

      const changed = KEYS.filter(
        (k) => body[k] !== undefined && JSON.stringify(body[k]) !== JSON.stringify(before[k]),
      );
      if (changed.length) {
        await deps.pool.query(
          `insert into settings (key, value, updated_at)
           select k, v, now() from unnest($1::text[], $2::jsonb[]) as t(k, v)
           on conflict (key) do update set value = excluded.value, updated_at = now()`,
          [changed, changed.map((k) => JSON.stringify(body[k]))],
        );
        await audit(deps, req, {
          action: 'update',
          resource: 'settings',
          before: Object.fromEntries(changed.map((k) => [k, before[k]])),
          after: Object.fromEntries(changed.map((k) => [k, body[k]])),
        });
      }
      return { values: await loadSettings(deps), changed };
    },
  );

  // ---- Branding (Settings → Branding) ---------------------------------------------------------

  r.patch(
    '/settings/branding',
    { preValidation: requireAdmin, schema: { tags, body: brandingBody } },
    async (req) => {
      const before = await loadBranding(deps);
      const next = { ...before, ...req.body };
      await deps.pool.query(
        `insert into settings (key, value) values ('branding', $1::jsonb)
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [JSON.stringify(next)],
      );
      // Images are logged by size only.
      const brief = (b: typeof next) => ({
        ...b,
        logo: b.logo ? `${Math.round(b.logo.length / 1365)} KB image` : null,
        favicon: b.favicon ? `${Math.round(b.favicon.length / 1365)} KB image` : null,
      });
      await audit(deps, req, {
        action: 'update',
        resource: 'branding',
        before: brief(before),
        after: brief(next),
      });
      return next;
    },
  );

  // ---- Bot lists -------------------------------------------------------------------------------

  const botListsOut = async () => {
    const [ranges, sigs, bundled] = await Promise.all([
      userRanges(deps),
      deps.pool.query<{ substring: string }>(
        `select substring from bot_signatures where source = 'user' order by lower(substring)`,
      ),
      deps.pool.query<{ n: string }>(`select count(*)::text as n from bot_ip_ranges where source <> 'user'`),
    ]);
    return {
      ips: mergeRanges(ranges).flatMap(rangeToCidrs),
      signatures: sigs.rows.map((x) => x.substring),
      bundled_ranges: Number(bundled.rows[0]?.n ?? 0),
    };
  };

  r.get('/settings/bot-lists', { preValidation: requireAdmin, schema: { tags } }, botListsOut);

  r.post(
    '/settings/bot-lists/ips',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        body: z.object({
          action: z.enum(['add', 'remove', 'clear']),
          text: z.string().max(5_000_000).default(''),
        }),
      },
    },
    async (req) => {
      const { action, text } = req.body;
      const current = await userRanges(deps);
      let next: Range[] = [];
      let bad: string[] = [];
      if (action !== 'clear') {
        const parsed = parseLines(text);
        bad = parsed.bad;
        if (!parsed.ranges.length && !bad.length)
          throw new ValidationError('Enter IPs or ranges, one per line');
        next = action === 'add' ? [...current, ...parsed.ranges] : subtractRanges(current, parsed.ranges);
      }
      const count = await writeUserRanges(deps, next);
      await audit(deps, req, {
        action: 'update',
        resource: 'bot_ip_list',
        after: { action, blocks: count, rejected: bad.length },
      });
      return { ...(await botListsOut()), rejected: bad.slice(0, 50), rejected_count: bad.length };
    },
  );

  r.post(
    '/settings/bot-lists/signatures',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        body: z.object({
          action: z.enum(['add', 'remove', 'clear']),
          text: z.string().max(1_000_000).default(''),
        }),
      },
    },
    async (req) => {
      const { action, text } = req.body;
      const items = [
        ...new Set(
          text
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter((l) => l.length >= 3 && l.length <= 200),
        ),
      ];
      if (action !== 'clear' && !items.length)
        throw new ValidationError('Enter user-agent fragments (3 to 200 characters), one per line');
      if (action === 'clear') await deps.pool.query(`delete from bot_signatures where source = 'user'`);
      else if (action === 'add')
        await deps.pool.query(
          `insert into bot_signatures (substring, source) select unnest($1::text[]), 'user' on conflict (substring) do nothing`,
          [items],
        );
      else
        await deps.pool.query(
          `delete from bot_signatures where source = 'user' and lower(substring) = any($1::text[])`,
          [items.map((x) => x.toLowerCase())],
        );
      await audit(deps, req, {
        action: 'update',
        resource: 'bot_signatures',
        after: { action, count: items.length },
      });
      return botListsOut();
    },
  );
};
