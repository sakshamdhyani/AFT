import type pg from 'pg';
import type { FieldSources, GeoDbEntry } from '@aft/geo';
import {
  compileCampaign,
  RangeSet,
  parseIpRule,
  type CompiledCampaign,
  type EngineSettings,
  type RawCampaign,
} from '@aft/engine';

export interface DomainCfg {
  id: string;
  name: string;
  allow_indexing: boolean;
  https_only: boolean;
  index_campaign_id: string | null;
  intercept_404: boolean;
  cloudflare_proxy: boolean;
}

export interface RouterSettings {
  engine: EngineSettings;
  ignorePrefetch: boolean;
  landerPath: string;
  botUaList: boolean;
  botIpList: boolean;
  /** Bot files from the IP files folder. */
  botIpFiles: boolean;
  emptyUaIsBot: boolean;
  spamReferrers: boolean;
  statsEnabled: boolean;
  /** Path key of the conversion postback endpoint, `/<key>/postback`. */
  postbackKey: string;
}

/**
 * Compiled routing config, cached per process. Every table the router reads bumps
 * `config_epoch` through a trigger; the router polls it every 2 s and drops its caches
 * when it changes (docs/build/04 §6.2, without Redis pub/sub).
 */
export class RouterConfig {
  epoch = -1;
  private byAlias = new Map<string, Promise<CompiledCampaign | null>>();
  private byId = new Map<string, Promise<CompiledCampaign | null>>();
  /** Last good copy of each campaign; unlike the caches above it survives config changes. */
  private lastGood = new Map<string, CompiledCampaign>();
  domains = new Map<string, DomainCfg>();
  settings!: RouterSettings;
  botSignatures: string[] = [];
  botRanges = new RangeSet([]);
  watched = new Set<string>();
  /** Installed geo files and the field → database choice (docs/build/07 §5.2–5.3). */
  geoDbs: GeoDbEntry[] = [];
  geoSources: FieldSources | null = null;
  /** Called after global config is reloaded (geo readers swap files here). */
  readonly onReload: (() => void)[] = [];
  private askCache = new Map<string, { ok: boolean; at: number }>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly pool: pg.Pool) {}

  async start(pollMs = 2000): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh().catch(() => undefined), pollMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Reloads global config when the epoch moved; always refreshes the Log-panel watch list. */
  async refresh(): Promise<void> {
    const r = await this.pool.query<{ epoch: string; watched: string[] }>(
      `select (select epoch from config_epoch where id = 1)::text as epoch,
              coalesce((select array_agg(campaign_id::text) from traffic_log_watch where until > now()), '{}') as watched`,
    );
    this.watched = new Set(r.rows[0]?.watched ?? []);
    const epoch = Number(r.rows[0]?.epoch ?? 0);
    if (epoch === this.epoch) return;
    await this.loadGlobal();
    this.byAlias.clear();
    this.byId.clear();
    this.askCache.clear();
    this.epoch = epoch;
    for (const fn of this.onReload) fn();
  }

  /**
   * Caddy's on-demand TLS asks before it requests a certificate (docs/build/07 §3): only known
   * domains whose DNS already points here, and not while the failure limit holds them back.
   */
  async canIssueCert(name: string): Promise<boolean> {
    const key = name.toLowerCase();
    const hit = this.askCache.get(key);
    if (hit && Date.now() - hit.at < 10_000) return hit.ok;
    const r = await this.pool.query(
      `select 1 from domains where name = $1 and deleted_at is null and dns_ok
          and status <> 'suspended' and (ssl_blocked_until is null or ssl_blocked_until < now())`,
      [key],
    );
    const ok = !!r.rowCount;
    this.askCache.set(key, { ok, at: Date.now() });
    if (this.askCache.size > 10_000) this.askCache.clear();
    return ok;
  }

  private async loadGlobal(): Promise<void> {
    const [settings, domains, sigs, ranges, rates, geo] = await Promise.all([
      this.pool.query<{ key: string; value: unknown }>('select key, value from settings'),
      this.pool.query<DomainCfg>(
        `select id::text, name::text, allow_indexing, https_only, index_campaign_id::text, intercept_404, cloudflare_proxy
         from domains where deleted_at is null`,
      ),
      this.pool.query<{ substring: string }>('select substring from bot_signatures'),
      this.pool.query<{ range: string }>('select range::text from bot_ip_ranges'),
      this.pool.query<{ currency: string; rate: string }>(
        'select trim(currency) as currency, rate_to_base::text as rate from exchange_rates',
      ),
      this.pool.query<GeoDbEntry>('select code, file_path from geo_dbs where file_path is not null'),
    ]);
    const s = Object.fromEntries(settings.rows.map((x) => [x.key, x.value])) as Record<string, unknown>;
    const aliases: Record<string, string> = {};
    for (const [field, names] of Object.entries(
      (s['main.param_aliases'] as Record<string, string[] | string>) ?? {},
    )) {
      for (const n of Array.isArray(names) ? names : [names]) aliases[n] = field;
    }
    this.settings = {
      engine: {
        paramAliases: aliases,
        trackingCookies: s['main.tracking_cookies'] !== false,
        gdpr: s['privacy.gdpr_mode'] === true,
        skipBotCost: s['bots.skip_cost'] === true,
        globalUniqTtlH: 24,
        lpTokenTtlMin: Number(s['system.lp_token_ttl_min'] ?? 60) || 60,
        baseCurrency: String(s['main.currency'] ?? 'USD').toUpperCase(),
        rates: Object.fromEntries(rates.rows.map((r) => [r.currency.toUpperCase(), Number(r.rate)])),
      },
      postbackKey: String(s['postback.key'] ?? ''),
      ignorePrefetch: s['main.ignore_prefetch'] !== false,
      landerPath: String(s['main.lander_path'] ?? '/lander'),
      botUaList: s['bots.extra_ua_list'] !== false,
      botIpList: s['bots.ip_list'] !== false,
      botIpFiles: s['bots.ip_files'] !== false,
      emptyUaIsBot: s['bots.empty_ua_is_bot'] === true,
      spamReferrers: s['bots.spam_referrers'] === true,
      statsEnabled: s['system.stats_enabled'] !== false,
    };
    this.geoDbs = geo.rows;
    this.geoSources = (s['geo.field_sources'] as FieldSources | undefined) ?? null;
    this.domains = new Map(domains.rows.map((d) => [d.name.toLowerCase(), d]));
    this.botSignatures = sigs.rows.map((x) => x.substring);
    this.botRanges = new RangeSet(
      ranges.rows.map((x) => parseIpRule(x.range)).filter((x): x is NonNullable<typeof x> => !!x),
    );
  }

  campaignByAlias(alias: string): Promise<CompiledCampaign | null> {
    const key = alias.toLowerCase();
    return this.lookup(this.byAlias, key, 'lower(c.alias) = $1', key);
  }

  /** Click API v3: the campaign whose API token this is (cached like aliases). */
  campaignByToken(token: string): Promise<CompiledCampaign | null> {
    if (!/^[0-9a-f]{16,64}$/i.test(token)) return Promise.resolve(null);
    return this.lookup(this.byAlias, `token:${token}`, 'c.api_token = $1', token);
  }

  campaignById(id: string): Promise<CompiledCampaign | null> {
    return this.lookup(this.byId, id, 'c.id = $1::bigint', id);
  }

  /**
   * Cached load. When the database cannot answer, the last good copy is used so that clicks keep
   * being routed; it is not cached, so the next click asks the database again.
   */
  private lookup(
    cache: Map<string, Promise<CompiledCampaign | null>>,
    key: string,
    where: string,
    value: string,
  ): Promise<CompiledCampaign | null> {
    const hit = cache.get(key);
    if (hit) return hit;
    const goodKey = `${where}|${value}`;
    const p: Promise<CompiledCampaign | null> = this.load(where, value).then(
      (c) => {
        if (c) this.lastGood.set(goodKey, c);
        else this.lastGood.delete(goodKey);
        return c;
      },
      (err: unknown) => {
        if (cache.get(key) === p) cache.delete(key);
        const old = this.lastGood.get(goodKey);
        if (old) return old;
        throw err;
      },
    );
    cache.set(key, p);
    return p;
  }

  /** Loads and compiles one campaign (the only SQL on a cold click path). */
  private async load(where: string, value: string): Promise<CompiledCampaign | null> {
    const c = await this.pool.query(
      `select c.*, c.id::text as id from campaigns c where ${where} and c.deleted_at is null`,
      [value],
    );
    const campaign = c.rows[0];
    if (!campaign) return null;
    const flows = await this.pool.query(
      `select f.*, f.id::text as id,
         coalesce((select json_agg(json_build_object('landing_id', landing_id::text, 'share', share, 'state', state)) from flow_landings where flow_id = f.id), '[]') as landings,
         coalesce((select json_agg(json_build_object('offer_id', offer_id::text, 'share', share, 'state', state)) from flow_offers where flow_id = f.id), '[]') as offers
       from flows f where f.campaign_id = $1 and f.deleted_at is null`,
      [campaign.id],
    );
    const landingIds = new Set<string>();
    const offerIds = new Set<string>();
    const listIds = new Set<string>();
    const profileIds = new Set<string>();
    for (const f of flows.rows) {
      for (const l of f.landings) landingIds.add(l.landing_id);
      for (const o of f.offers) offerIds.add(o.offer_id);
      for (const flt of f.filters ?? []) {
        for (const id of flt.lists ?? []) listIds.add(String(id));
        for (const id of flt.geo_profile_ids ?? []) profileIds.add(String(id));
      }
    }
    // Cap fallbacks can point outside the flow.
    const offerRows = async (ids: string[]) =>
      (
        await this.pool.query(
          `select o.*, o.id::text as id, o.affiliate_network_id::text as affiliate_network_id, o.cap_alt_offer_id::text as cap_alt_offer_id,
             n.name as network_name, n.offer_params as network_offer_params
           from offers o left join affiliate_networks n on n.id = o.affiliate_network_id and n.deleted_at is null
           where o.id = any($1::bigint[])`,
          [ids],
        )
      ).rows;
    const offers = await offerRows([...offerIds]);
    for (let hop = 0; hop < 5; hop++) {
      const missing = offers
        .map((o) => o.cap_alt_offer_id)
        .filter((id) => id && !offers.some((o) => o.id === id));
      if (!missing.length) break;
      offers.push(...(await offerRows(missing)));
    }
    const [landings, source, lists, profiles] = await Promise.all([
      this.pool.query('select *, id::text as id from landings where id = any($1::bigint[])', [
        [...landingIds],
      ]),
      campaign.source_id
        ? this.pool.query(
            'select id::text, name, parameters from traffic_sources where id = $1 and deleted_at is null',
            [campaign.source_id],
          )
        : null,
      this.pool.query<{ list_id: string; v: string }>(
        `select list_id::text, coalesce(host(ip_range) || case when masklen(ip_range) < (case when family(ip_range) = 4 then 32 else 128 end) then '/' || masklen(ip_range) else '' end, value) as v
         from bw_list_items where list_id = any($1::bigint[])`,
        [[...listIds]],
      ),
      this.pool.query<{ id: string; countries: string[] }>(
        'select id::text, countries from geo_profiles where id = any($1::bigint[])',
        [[...profileIds]],
      ),
    ]);
    const listMap: Record<string, string[]> = {};
    for (const x of lists.rows) (listMap[x.list_id] ??= []).push(x.v);
    const raw: RawCampaign = {
      campaign,
      flows: flows.rows,
      landings: landings.rows,
      offers,
      source: source?.rows[0] ?? null,
      lists: listMap,
      geoProfiles: Object.fromEntries(profiles.rows.map((p) => [p.id, p.countries.map((c) => c.trim())])),
    };
    return compileCampaign(raw);
  }
}
