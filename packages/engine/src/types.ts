import type { Matcher } from './match.js';
import type { RangeSet } from './ip.js';

export type PageType = 'local' | 'redirect' | 'preload' | 'action';
export type RedirectType =
  'http302' | 'meta' | 'js' | 'blank_referrer' | 'curl' | 'double_meta' | 'form_submit' | 'iframe' | 'remote';
export type ActionType = 'send_to_campaign' | 'not_found' | 'show_text' | 'show_html' | 'do_nothing';

/** One entry of flows.filters as stored (docs/build/02 §9). */
export interface FilterDef {
  type: string;
  negate?: boolean;
  values?: string[];
  lists?: (number | string)[];
  geo_profile_ids?: (number | string)[];
  name?: string;
  index?: number;
  scope?: 'flow' | 'campaign' | 'global';
  op?: '>' | '>=' | '<' | '<=' | '=';
  version?: string;
  from?: string;
  to?: string;
  tz?: string;
  schedule?: Record<string, [number, number][]>;
  period?: 'hour' | 'day' | 'total';
  max?: number;
}

export interface CompiledFilter {
  def: FilterDef;
  negate: boolean;
  matcher?: Matcher;
  set?: Set<string>;
  ranges?: RangeSet;
  label: string;
}

export interface PageTarget {
  id: string;
  name: string;
  type: PageType;
  url: string | null;
  redirectType: RedirectType;
  action: ActionType | null;
  actionPayload: string | null;
  folder: string | null;
}

export interface CompiledOffer extends PageTarget {
  networkId: string | null;
  networkName: string | null;
  offerParams: string | null;
  payout: number;
  payoutType: 'cpa' | 'cpc';
  currency: string;
  values: Record<string, string>;
  cap: { daily: number; tz: string; altId: string | null } | null;
}

export interface CompiledFlow {
  id: string;
  name: string;
  type: 'forced' | 'regular' | 'default';
  position: number;
  weight: number;
  collect: boolean;
  schema: 'landings_offers' | 'redirect' | 'action';
  offerSelect: 'after_click' | 'before_click';
  redirectUrl: string | null;
  redirectType: RedirectType;
  action: ActionType | null;
  actionPayload: string | null;
  filterMode: 'and' | 'or';
  filters: CompiledFilter[];
  landings: { id: string; share: number }[];
  /** Share of the "Without landing" pseudo-entry. */
  directShare: number;
  offers: { id: string; share: number }[];
}

export interface ParamName {
  name: string;
  label?: string;
}

export interface CompiledCampaign {
  id: string;
  v: number;
  alias: string;
  name: string;
  state: 'active' | 'disabled';
  rotation: 'position' | 'weight';
  bindMode: 'off' | 'flows' | 'flows_landings' | 'flows_landings_offers';
  uniq: { method: 'ip' | 'ip_ua' | 'param'; param: string | null; cookies: boolean; ttlH: number };
  cost: { model: string; value: number; currency: string; fromParam: boolean; loss: number };
  /** Click API v3 token (server clients). */
  apiToken: string;
  tracking: {
    method: 'redirect' | 'js_script' | 'server_client';
    sendSeReferrer: boolean;
    titleAsKeyword: boolean;
    sendQuery: boolean;
  };
  /** canonical field → query parameter name (source merged with campaign overrides). */
  params: Record<string, ParamName>;
  source: { id: string; name: string } | null;
  forced: CompiledFlow[];
  regular: CompiledFlow[];
  default: CompiledFlow | null;
  flowsById: Map<string, CompiledFlow>;
  landings: Map<string, PageTarget>;
  offers: Map<string, CompiledOffer>;
}

/** What the router knows about a request. */
export interface ClickInput {
  ip: string;
  userAgent: string;
  referrer: string;
  acceptLanguage: string;
  xRequestedWith: string;
  query: Record<string, string>;
  host: string;
  /** e.g. https://track.example.com */
  origin: string;
  cookies: Record<string, string>;
}

/** Output of the geo/UA stage. */
export interface Enrichment {
  country: string;
  region: string;
  city: string;
  isp: string;
  asn: number | null;
  operator: string;
  connectionType: string;
  isProxy: boolean;
  deviceType: string;
  deviceBrand: string;
  deviceModel: string;
  os: string;
  osVersion: string;
  browser: string;
  browserVersion: string;
  language: string;
  searchEngine: string;
  /** Keyword found in a search-engine referrer. */
  seKeyword: string;
  site: string;
  isEmptyReferrer: boolean;
  isIpv6: boolean;
  isBot: boolean;
  botReason: string | null;
  /** Code of the geo database that gave each detail. */
  geoSources?: Partial<Record<string, string>> | null;
}

/** Click row (docs/build/02 §6.1) as the router emits it. */
export interface ClickRecord {
  subid: string;
  created_at: string;
  campaign_id: string;
  flow_id: string | null;
  landing_id: string | null;
  offer_id: string | null;
  source_id: string | null;
  affiliate_network_id: string | null;
  parent_campaign_id: string | null;
  visitor_code: string | null;
  ip: string;
  country: string;
  region: string;
  city: string;
  isp: string;
  asn: number | null;
  operator: string;
  connection_type: string;
  device_type: string;
  device_brand: string;
  device_model: string;
  os: string;
  os_version: string;
  browser: string;
  browser_version: string;
  language: string;
  user_agent: string;
  referrer: string;
  search_engine: string;
  keyword: string;
  site: string;
  external_id: string;
  creative_id: string;
  ad_campaign_id: string;
  sub_ids: string[];
  params: Record<string, string>;
  is_bot: boolean;
  bot_reason: string | null;
  geo_sources?: Partial<Record<string, string>> | null;
  is_proxy: boolean;
  is_unique_campaign: boolean;
  is_unique_flow: boolean;
  is_unique_global: boolean;
  is_empty_referrer: boolean;
  lp_viewed: boolean;
  cost: number;
}

export type RouterResponse =
  | { kind: 'redirect'; url: string; status?: 301 | 302 }
  | { kind: 'html'; body: string; noReferrer?: boolean }
  | { kind: 'text'; body: string }
  | { kind: 'not_found' }
  | { kind: 'empty' }
  /** Server-side fetch done by the router (curl/remote/preload). */
  | { kind: 'fetch'; mode: 'curl' | 'remote' | 'preload'; url: string }
  /** Serve a local landing or offer folder with macros rendered. */
  | { kind: 'local'; root: 'landers' | 'offers'; folder: string };

/** Live state the engine needs: Redis in production, memory in tests/dev. */
export interface ClickStore {
  /** SET NX EX for each key; true when the key was new. */
  firstSeen(keys: string[], ttlSec: number): Promise<boolean[]>;
  getBinding(campaignId: string, visitorKey: string): Promise<Binding | null>;
  setBinding(campaignId: string, visitorKey: string, b: Binding, ttlSec: number): Promise<void>;
  /** INCR with expiry on first use; returns the new value. */
  incr(key: string, ttlSec: number | null): Promise<number>;
  get(key: string): Promise<number>;
  /** Sets a counter (offer cap counts synced from PostgreSQL). */
  setCount(key: string, value: number, ttlSec: number): Promise<void>;
  /** Small JSON blobs with expiry (LP click context). */
  putJson(key: string, value: unknown, ttlSec: number): Promise<void>;
  getJson<T>(key: string): Promise<T | null>;
}

export interface Binding {
  flow?: string;
  landing?: string;
  offer?: string;
}

/** Payload signed into an LP token. */
export interface LpTokenData {
  subid: string;
  campaign: string;
  flow: string;
  landing: string;
  offer?: string;
  exp: number;
}
