import { isIP } from 'node:net';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { encryptionKey, NotFoundError, ValidationError } from '@aft/config';
import {
  accountValues,
  missingFields,
  packValues,
  PROVIDER_KEYS,
  PROVIDERS,
  ProviderError,
  providerCtx,
  syncAccountCosts,
  upsertDnsRecord,
  type IntegrationAccountRow,
  type ProviderKey,
} from '@aft/db';
import type { AppDeps } from '../deps.js';
import { audit } from '../audit.js';
import { requireAdmin } from '../auth/plugin.js';
import { idParam, okOut } from './schemas.js';
import { publicIps } from './domains.js';

/**
 * Integrations (docs/build/05 §7–8, UI spec §4.18): ad platform accounts for cost import and
 * conversion sending, and DNS accounts that create A records. Credentials never leave the server.
 */

const providerEnum = z.enum(PROVIDER_KEYS as [ProviderKey, ...ProviderKey[]]);
const valuesSchema = z.record(
  z.string(),
  z.union([z.string().max(4000), z.number(), z.boolean(), z.record(z.string(), z.string().max(200))]),
);

const accountBody = z.object({
  name: z.string().trim().min(1).max(200),
  campaign_ids: z.array(z.coerce.number().int().positive()).max(5000).default([]),
  values: valuesSchema.default({}),
  use_proxy: z.boolean().default(false),
  state: z.enum(['active', 'disabled']).default('active'),
});

const SELECT = `select a.id::text, a.provider, a.name, a.credentials, a.campaign_ids::text[], a.settings, a.use_proxy,
  a.state::text, a.status, a.last_error, a.last_run_at, a.last_success_at, a.next_update_at, a.created_at
  from integration_accounts a`;

export const integrationRoutes: FastifyPluginAsync<{ deps: AppDeps }> = async (app, { deps }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const tags = ['integrations'];
  const key = () => encryptionKey(deps.dataDir);

  const load = async (id: string) => {
    const row = (await deps.pool.query<IntegrationAccountRow>(`${SELECT} where a.id = $1`, [id])).rows[0];
    if (!row) throw new NotFoundError('Integration account');
    return row;
  };

  /** What the browser sees: settings, which secrets are set, never their values. */
  const out = (a: IntegrationAccountRow, names: Map<string, string>) => {
    const def = PROVIDERS[a.provider];
    let secretsSet: Record<string, boolean> = {};
    let readable = true;
    try {
      const v = accountValues(a, key());
      secretsSet = Object.fromEntries(def.fields.filter((f) => f.secret).map((f) => [f.key, !!v[f.key]]));
    } catch {
      readable = false;
    }
    return {
      id: a.id,
      provider: a.provider,
      name: a.name,
      campaign_ids: a.campaign_ids,
      campaigns: a.campaign_ids.map((id) => ({ id, name: names.get(id) ?? `#${id}` })),
      settings: a.settings,
      secrets_set: secretsSet,
      credentials_readable: readable,
      use_proxy: a.use_proxy,
      state: a.state,
      status: a.status,
      last_error: a.last_error,
      last_run_at: a.last_run_at,
      last_success_at: a.last_success_at,
      next_update_at: a.next_update_at,
      created_at: a.created_at,
    };
  };
  const campaignNames = async (ids: string[]) => {
    if (!ids.length) return new Map<string, string>();
    const res = await deps.pool.query<{ id: string; name: string }>(
      'select id::text, name from campaigns where id = any($1::bigint[])',
      [ids],
    );
    return new Map(res.rows.map((x) => [x.id, x.name]));
  };

  const checkCampaigns = async (ids: number[]) => {
    if (!ids.length) return;
    const res = await deps.pool.query<{ n: number }>(
      'select count(*)::int as n from campaigns where id = any($1::bigint[]) and deleted_at is null',
      [ids],
    );
    if (res.rows[0]!.n !== new Set(ids).size)
      throw new ValidationError('Some campaigns do not exist', {
        fields: { campaign_ids: 'Some campaigns do not exist' },
      });
  };

  const checkValues = (
    provider: ProviderKey,
    values: Record<string, unknown>,
    existing?: IntegrationAccountRow,
  ) => {
    const def = PROVIDERS[provider];
    // Secrets left empty on edit keep their saved value.
    const merged = existing
      ? { ...accountValues(existing, key()), ...stripEmptySecrets(provider, values) }
      : values;
    const missing = missingFields(def, merged);
    if (missing.length)
      throw new ValidationError(`Required: ${missing.join(', ')}`, {
        fields: { values: `Required: ${missing.join(', ')}` },
      });
    for (const f of def.fields) {
      const v = values[f.key];
      if (v === undefined) continue;
      if (f.type === 'number' && (typeof v !== 'number' || !Number.isFinite(v)))
        throw new ValidationError(`${f.label} must be a number`, {
          fields: { [`values.${f.key}`]: `${f.label} must be a number` },
        });
      if (f.type === 'checkbox' && typeof v !== 'boolean')
        throw new ValidationError(`${f.label} must be true or false`, {
          fields: { [`values.${f.key}`]: `${f.label} must be true or false` },
        });
      if (f.type === 'event_map') {
        if (typeof v !== 'object' || v === null)
          throw new ValidationError(`${f.label}: wrong format`, {
            fields: { [`values.${f.key}`]: `${f.label}: wrong format` },
          });
        for (const [k, e] of Object.entries(v)) {
          if (!/^[a-z0-9_]{1,40}$/.test(k) || typeof e !== 'string' || e.length > 100)
            throw new ValidationError(`${f.label}: "${k}" is not valid`, {
              fields: { [`values.${f.key}`]: `${f.label}: "${k}" is not valid` },
            });
        }
      }
      if ((f.type === 'text' || f.type === 'number') && typeof v === 'object')
        throw new ValidationError(`${f.label}: wrong format`, {
          fields: { [`values.${f.key}`]: `${f.label}: wrong format` },
        });
    }
  };
  const stripEmptySecrets = (provider: ProviderKey, values: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(values).filter(
        ([k, v]) => !(PROVIDERS[provider].fields.find((f) => f.key === k)?.secret && v === ''),
      ),
    );

  // -------------------------------------------------------------------------------------------

  r.get('/integrations/providers', { preValidation: requireAdmin, schema: { tags } }, async () =>
    PROVIDER_KEYS.map((k) => {
      const d = PROVIDERS[k];
      return {
        key: d.key,
        label: d.label,
        kinds: d.kinds,
        description: d.description,
        docs: d.docs,
        fields: d.fields,
      };
    }),
  );

  r.get('/integrations', { preValidation: requireAdmin, schema: { tags } }, async () => {
    const counts = await deps.pool.query<{ provider: string; n: number; errors: number }>(
      `select provider, count(*)::int as n, count(*) filter (where status = 'error' and state = 'active')::int as errors
       from integration_accounts group by provider`,
    );
    const proxy = await deps.pool.query<{ value: string }>(
      `select value from settings where key = 'integrations.proxy_url'`,
    );
    const p = proxy.rows[0]?.value;
    return {
      counts: Object.fromEntries(counts.rows.map((c) => [c.provider, { accounts: c.n, errors: c.errors }])),
      proxy_url: typeof p === 'string' ? maskProxy(p) : '',
      public_ips: publicIps(),
    };
  });

  r.put(
    '/integrations/proxy',
    {
      preValidation: requireAdmin,
      schema: { tags, body: z.object({ proxy_url: z.string().trim().max(500) }), response: { 200: okOut } },
    },
    async (req) => {
      let v = req.body.proxy_url;
      if (v.includes('••••')) {
        // The masked password from GET stands for the saved one.
        const old = await deps.pool.query<{ value: string }>(
          `select value from settings where key = 'integrations.proxy_url'`,
        );
        try {
          const u = new URL(v.replace('••••', 'x'));
          u.password = new URL(String(old.rows[0]?.value ?? '')).password;
          v = u.toString().replace(/\/$/, '');
        } catch {
          throw new ValidationError('Enter the proxy password again', {
            fields: { proxy_url: 'Enter the proxy password again' },
          });
        }
      }
      if (v) {
        let u: URL;
        try {
          u = new URL(v);
        } catch {
          throw new ValidationError('Use http://user:password@host:port', {
            fields: { proxy_url: 'Use http://user:password@host:port' },
          });
        }
        if (!/^https?:$/.test(u.protocol) || !u.port)
          throw new ValidationError('Use http://user:password@host:port', {
            fields: { proxy_url: 'Use http://user:password@host:port' },
          });
      }
      await deps.pool.query(
        `insert into settings (key, value) values ('integrations.proxy_url', to_jsonb($1::text))
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [v],
      );
      await audit(deps, req, {
        action: 'update',
        resource: 'settings',
        resource_id: 'integrations.proxy_url',
      });
      return { ok: true as const };
    },
  );

  r.get(
    '/integrations/accounts',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        querystring: z.object({
          provider: providerEnum.optional(),
          campaign_id: z.coerce.number().int().positive().optional(),
          search: z.string().max(200).optional(),
        }),
      },
    },
    async (req) => {
      const { provider, campaign_id, search } = req.query;
      const res = await deps.pool.query<IntegrationAccountRow>(
        `${SELECT} where ($1::text is null or a.provider = $1)
           and ($2::bigint is null or cardinality(a.campaign_ids) = 0 or $2 = any(a.campaign_ids))
           and ($3::text is null or a.name ilike '%' || $3 || '%')
         order by a.provider, a.name, a.id`,
        [provider ?? null, campaign_id ?? null, search?.trim() || null],
      );
      const names = await campaignNames([...new Set(res.rows.flatMap((a) => a.campaign_ids))]);
      return res.rows.map((a) => out(a, names));
    },
  );

  r.get(
    '/integrations/accounts/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam } },
    async (req) => {
      const a = await load(req.params.id);
      return out(a, await campaignNames(a.campaign_ids));
    },
  );

  r.post(
    '/integrations/accounts',
    { preValidation: requireAdmin, schema: { tags, body: accountBody.extend({ provider: providerEnum }) } },
    async (req) => {
      const b = req.body;
      checkValues(b.provider, b.values);
      await checkCampaigns(b.campaign_ids);
      const { credentials, settings } = packValues(PROVIDERS[b.provider], b.values, key());
      const res = await deps.pool.query<{ id: string }>(
        `insert into integration_accounts (provider, name, credentials, campaign_ids, settings, use_proxy, state)
         values ($1, $2, $3, $4, $5, $6, $7::entity_state) returning id::text`,
        [b.provider, b.name, credentials, b.campaign_ids, settings, b.use_proxy, b.state],
      );
      const id = res.rows[0]!.id;
      await audit(deps, req, {
        action: 'create',
        resource: 'integration',
        resource_id: id,
        after: {
          provider: b.provider,
          name: b.name,
          campaign_ids: b.campaign_ids,
          settings,
          use_proxy: b.use_proxy,
        },
      });
      const a = await load(id);
      return out(a, await campaignNames(a.campaign_ids));
    },
  );

  r.put(
    '/integrations/accounts/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam, body: accountBody.partial() } },
    async (req) => {
      const before = await load(req.params.id);
      const b = req.body;
      const values = b.values ?? {};
      if (b.values) checkValues(before.provider, values, before);
      if (b.campaign_ids) await checkCampaigns(b.campaign_ids);
      const packed = b.values
        ? packValues(PROVIDERS[before.provider], { ...before.settings, ...values }, key(), before.credentials)
        : null;
      await deps.pool.query(
        `update integration_accounts set
           name = coalesce($2, name), campaign_ids = coalesce($3, campaign_ids),
           credentials = coalesce($4, credentials), settings = coalesce($5, settings),
           use_proxy = coalesce($6, use_proxy), state = coalesce($7::entity_state, state),
           -- new credentials or links: check again soon
           next_update_at = case when $4::text is not null or $3::bigint[] is not null then null else next_update_at end,
           status = case when $4::text is not null then 'pending' else status end,
           updated_at = now()
         where id = $1`,
        [
          req.params.id,
          b.name ?? null,
          b.campaign_ids ?? null,
          packed?.credentials ?? null,
          packed?.settings ?? null,
          b.use_proxy ?? null,
          b.state ?? null,
        ],
      );
      const after = await load(req.params.id);
      await audit(deps, req, {
        action: 'update',
        resource: 'integration',
        resource_id: req.params.id,
        before: {
          name: before.name,
          campaign_ids: before.campaign_ids,
          settings: before.settings,
          state: before.state,
        },
        after: {
          name: after.name,
          campaign_ids: after.campaign_ids,
          settings: after.settings,
          state: after.state,
        },
      });
      return out(after, await campaignNames(after.campaign_ids));
    },
  );

  r.post(
    '/integrations/accounts/:id/duplicate',
    { preValidation: requireAdmin, schema: { tags, params: idParam } },
    async (req) => {
      const a = await load(req.params.id);
      const res = await deps.pool.query<{ id: string }>(
        `insert into integration_accounts (provider, name, credentials, campaign_ids, settings, use_proxy, state)
         select provider, name || ' (copy)', credentials, campaign_ids, settings, use_proxy, 'disabled'
         from integration_accounts where id = $1 returning id::text`,
        [a.id],
      );
      await audit(deps, req, { action: 'create', resource: 'integration', resource_id: res.rows[0]!.id });
      const c = await load(res.rows[0]!.id);
      return out(c, await campaignNames(c.campaign_ids));
    },
  );

  r.delete(
    '/integrations/accounts/:id',
    { preValidation: requireAdmin, schema: { tags, params: idParam, response: { 200: okOut } } },
    async (req) => {
      const a = await load(req.params.id);
      await deps.pool.query('delete from integration_accounts where id = $1', [a.id]);
      await audit(deps, req, {
        action: 'delete',
        resource: 'integration',
        resource_id: a.id,
        before: { provider: a.provider, name: a.name },
      });
      return { ok: true as const };
    },
  );

  r.post(
    '/integrations/accounts/:id/test',
    { preValidation: requireAdmin, schema: { tags, params: idParam } },
    async (req) => {
      const a = await load(req.params.id);
      try {
        const message = await PROVIDERS[a.provider].test(await providerCtx(deps.pool, a, { key: key() }));
        return { ok: true, message };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    },
  );

  r.post(
    '/integrations/accounts/:id/sync',
    { preValidation: requireAdmin, schema: { tags, params: idParam } },
    async (req) => {
      const a = await load(req.params.id);
      if (!PROVIDERS[a.provider].syncCosts)
        throw new ValidationError('This integration does not import costs', {
          fields: { id: 'This integration does not import costs' },
        });
      try {
        const res = await syncAccountCosts(deps.pool, a, { key: key() });
        await audit(deps, req, {
          action: 'sync_costs',
          resource: 'integration',
          resource_id: a.id,
          after: res,
        });
        return { ok: true, ...res };
      } catch (e) {
        return { ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    },
  );

  r.get(
    '/integrations/accounts/:id/costs',
    { preValidation: requireAdmin, schema: { tags, params: idParam } },
    async (req) => {
      const a = await load(req.params.id);
      const res = await deps.pool.query<{
        ad_campaign_id: string;
        campaign_id: string;
        campaign: string | null;
        amount: string;
        hours: number;
        last_hour: Date;
      }>(
        `select i.ad_campaign_id, i.campaign_id::text, c.name as campaign, sum(i.amount)::text as amount,
           count(distinct i.hour)::int as hours, max(i.hour) as last_hour
         from cost_imports i left join campaigns c on c.id = i.campaign_id
         where i.integration_account_id = $1 and i.hour >= now() - interval '3 days'
         group by 1, 2, 3 order by sum(i.amount) desc limit 500`,
        [a.id],
      );
      return res.rows;
    },
  );

  r.post(
    '/integrations/dns-record',
    {
      preValidation: requireAdmin,
      schema: {
        tags,
        body: z.object({
          account_id: z.coerce.number().int().positive(),
          names: z
            .array(
              z
                .string()
                .trim()
                .toLowerCase()
                .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/),
            )
            .min(1)
            .max(100),
          ip: z.string().trim().optional(),
        }),
      },
    },
    async (req) => {
      const ip = req.body.ip || publicIps().find((x) => isIP(x) === 4);
      if (!ip || isIP(ip) !== 4)
        throw new ValidationError('Give the server IPv4 address (PUBLIC_IP is not set on this server)', {
          fields: { ip: 'Give the server IPv4 address (PUBLIC_IP is not set on this server)' },
        });
      const a = await load(String(req.body.account_id));
      const results: { name: string; ok: boolean; message: string }[] = [];
      for (const name of req.body.names) {
        try {
          results.push({
            name,
            ok: true,
            message: await upsertDnsRecord(deps.pool, a.id, name, ip, { key: key() }),
          });
          await deps.pool.query(
            `update domains set dns_provider = $2, updated_at = now() where name = $1 and deleted_at is null`,
            [name, a.provider],
          );
        } catch (e) {
          results.push({
            name,
            ok: false,
            message: e instanceof ProviderError || e instanceof Error ? e.message : String(e),
          });
        }
      }
      await audit(deps, req, {
        action: 'dns_record',
        resource: 'integration',
        resource_id: a.id,
        after: { ip, results },
      });
      return { ip, results };
    },
  );
};

/** http://user:secret@host:1 → http://user:••••@host:1 */
function maskProxy(v: string): string {
  try {
    const u = new URL(v);
    if (u.password) u.password = '••••';
    return decodeURIComponent(u.toString()).replace(/\/$/, '');
  } catch {
    return v;
  }
}
