/** Shared shapes of the ad platform integrations (docs/build/05 §7–8). */

export type ProviderKey =
  'facebook_costs' | 'facebook_capi' | 'google_ads' | 'tiktok' | 'cloudflare' | 'namecheap';
export type ProviderKind = 'costs' | 'conversions' | 'dns';

export interface FieldDef {
  key: string;
  label: string;
  type: 'text' | 'number' | 'event_map' | 'checkbox';
  /** Stored encrypted and never sent back to the browser. */
  secret?: boolean;
  required?: boolean;
  default?: string | number | boolean | Record<string, string>;
  hint?: string;
  placeholder?: string;
  /** Only used for this kind (e.g. a Google Ads field needed only for conversions). */
  for?: ProviderKind;
}

/** What a provider gets to work with: decrypted credentials, settings and a proxy-aware fetch. */
export interface ProviderCtx {
  values: Record<string, unknown>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
}

/** Spend of one ad platform campaign in one UTC hour, in `currency`. */
export interface CostRow {
  ad_campaign_id: string;
  hour: Date;
  amount: number;
  currency: string;
}

/** A conversion as an ad platform needs it. */
export interface SinkConversion {
  id: string;
  subid: string;
  type_key: string;
  /** The platform's event name or conversion action for this type (from the account's mapping). */
  event: string;
  created_at: Date;
  revenue: number;
  currency: string;
  ip: string | null;
  user_agent: string | null;
  referrer: string | null;
  external_id: string | null;
  params: Record<string, string>;
  click_at: Date;
}

export interface SinkResult {
  ok: boolean;
  status: number | null;
  body: string;
  /** Retrying will not help (bad token, bad mapping). */
  permanent?: boolean;
  url: string;
}

export interface ProviderDef {
  key: ProviderKey;
  label: string;
  kinds: ProviderKind[];
  description: string;
  docs: string;
  fields: FieldDef[];
  /** Checks the credentials; returns a short description of what it reached. */
  test(ctx: ProviderCtx): Promise<string>;
  /** null when the account is not set up to import costs. */
  syncCosts?(ctx: ProviderCtx, since: Date, until: Date): Promise<CostRow[] | null>;
  sendConversion?(ctx: ProviderCtx, conv: SinkConversion): Promise<SinkResult>;
  /** Points `name` (a domain or subdomain) at `ip` with an A record; returns what it did. */
  upsertARecord?(ctx: ProviderCtx, name: string, ip: string): Promise<string>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly permanent = false,
  ) {
    super(message);
  }
}
