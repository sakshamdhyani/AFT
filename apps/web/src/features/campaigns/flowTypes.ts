/** Flow shapes and the filter catalogue (docs/AFT-UI-spec.md §8.2, docs/build/04 §6.1). */

export interface FilterDef {
  type: string;
  negate?: boolean;
  values?: string[];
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
  /** Black and White list ids whose lines join this filter's values. */
  lists?: string[];
  /** Geo profile ids whose countries join a Country filter. */
  geo_profile_ids?: string[];
}

export interface Share {
  id: string;
  name?: string;
  share: number;
  state: 'active' | 'disabled';
}

export interface Flow {
  id: string;
  campaign_id?: string;
  name: string;
  type: 'forced' | 'regular' | 'default';
  position: number;
  weight: string | number;
  collect_clicks: boolean;
  schema: 'landings_offers' | 'redirect' | 'action';
  offer_select: 'after_click' | 'before_click';
  redirect_url: string | null;
  redirect_type: string | null;
  action: string | null;
  action_payload: string | null;
  filter_mode: 'and' | 'or';
  filters: FilterDef[];
  direct_share: string | number;
  state: 'active' | 'disabled';
  landings: { landing_id: string; share: string | number; state: 'active' | 'disabled'; name?: string }[];
  offers: { offer_id: string; share: string | number; state: 'active' | 'disabled'; name?: string }[];
  stats?: { clicks: number; uniq: number; bots: number };
}

export type ValueKind =
  | 'list'
  | 'none'
  | 'country'
  | 'version'
  | 'sub_id'
  | 'parameter'
  | 'date'
  | 'timetable'
  | 'limit'
  | 'uniqueness'
  | 'choice';

export interface FilterType {
  type: string;
  label: string;
  kind: ValueKind;
  hint?: string;
  choices?: string[];
}

export const FILTER_TYPES: FilterType[] = [
  { type: 'country', label: 'Country', kind: 'country' },
  { type: 'region', label: 'State / Region', kind: 'list', hint: 'One per line, exact name' },
  { type: 'city', label: 'City', kind: 'list', hint: 'One per line, exact name' },
  { type: 'language', label: 'Language', kind: 'list', hint: 'Two-letter codes, e.g. en, de' },
  {
    type: 'device_type',
    label: 'Device type',
    kind: 'choice',
    choices: [
      'desktop',
      'mobile',
      'tablet',
      'console',
      'player',
      'tv',
      'smart_display',
      'camera',
      'car',
      'wearable',
      'unknown',
    ],
  },
  {
    type: 'device_model',
    label: 'Device model',
    kind: 'list',
    hint: 'Matches when the model contains the text',
  },
  { type: 'os', label: 'OS', kind: 'list', hint: 'e.g. iOS, Android, Windows, Mac OS' },
  { type: 'os_version', label: 'OS version', kind: 'version' },
  { type: 'browser', label: 'Browser', kind: 'list', hint: 'e.g. Chrome, Mobile Safari, Firefox' },
  { type: 'browser_version', label: 'Browser version', kind: 'version' },
  { type: 'user_agent', label: 'User agent', kind: 'list', hint: 'Exact value or /regex/' },
  {
    type: 'bot',
    label: 'Bot',
    kind: 'none',
    hint: 'Crawler user agents, empty user agent (if enabled) and bot IP ranges',
  },
  { type: 'proxy', label: 'Web proxy', kind: 'none' },
  {
    type: 'ip',
    label: 'IP',
    kind: 'list',
    hint: '1.2.3.4, 1.2.3.*, 1.2.3.4-1.2.3.99, 10.0.0.0/8, IPv6 or /regex/',
  },
  { type: 'ipv6', label: 'IPv6', kind: 'none' },
  { type: 'isp', label: 'ISP', kind: 'list', hint: 'Masks * and ? allowed' },
  { type: 'operator', label: 'Mobile operator', kind: 'list', hint: 'Masks * and ? allowed' },
  { type: 'connection_type', label: 'Connection type', kind: 'list' },
  { type: 'referrer', label: 'Referrer', kind: 'list', hint: 'Masks * ?, /regex/, @empty' },
  { type: 'empty_referrer', label: 'Empty referrer', kind: 'none' },
  { type: 'site', label: 'Site', kind: 'list', hint: 'Referrer host or utm_source; masks allowed' },
  {
    type: 'search_engine',
    label: 'Search engine',
    kind: 'choice',
    choices: [
      'Google',
      'Bing',
      'Yahoo',
      'Yandex',
      'DuckDuckGo',
      'Baidu',
      'Naver',
      'Ecosia',
      'Brave',
      'Seznam',
      'Ask',
      'Sogou',
    ],
  },
  { type: 'keyword', label: 'Keyword', kind: 'list', hint: 'Masks, /regex/, @empty' },
  { type: 'x_requested_with', label: 'X-Requested-With', kind: 'list' },
  { type: 'ad_campaign_id', label: 'Ad campaign ID', kind: 'list', hint: 'Masks or /regex/' },
  { type: 'creative_id', label: 'Creative ID', kind: 'list', hint: 'Masks or /regex/' },
  { type: 'sub_id', label: 'Sub ID', kind: 'sub_id' },
  { type: 'parameter', label: 'Parameter', kind: 'parameter' },
  { type: 'uniqueness', label: 'Uniqueness', kind: 'uniqueness' },
  { type: 'date_between', label: 'Date between', kind: 'date' },
  { type: 'timetable', label: 'Timetable', kind: 'timetable' },
  { type: 'limit', label: 'Limit clicks', kind: 'limit' },
];

export const filterType = (t: string) => FILTER_TYPES.find((f) => f.type === t);

export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/** Default shape for a newly added filter. */
export function newFilter(type: string): FilterDef {
  switch (filterType(type)?.kind) {
    case 'none':
      return { type };
    case 'version':
      return { type, op: '>=', version: '' };
    case 'sub_id':
      return { type, index: 1, values: [] };
    case 'parameter':
      return { type, name: '', values: [] };
    case 'uniqueness':
      return { type, scope: 'campaign' };
    case 'date':
      return { type, from: '', to: '', tz: 'UTC' };
    case 'timetable':
      return {
        type,
        tz: 'UTC',
        schedule: Object.fromEntries(DAYS.slice(0, 5).map((d) => [d, [[9, 18]]])) as FilterDef['schedule'],
      };
    case 'limit':
      return { type, period: 'day', max: 1000 };
    default:
      return { type, values: [] };
  }
}

/** One-line summary for a flow card, e.g. `Country is not "IN", "PK"`. */
export function filterSummary(f: FilterDef): string {
  const t = filterType(f.type);
  const label =
    f.type === 'sub_id'
      ? `Sub ID ${f.index}`
      : f.type === 'parameter'
        ? `Parameter "${f.name}"`
        : (t?.label ?? f.type);
  const is = f.negate ? 'is not' : 'is';
  const vals =
    (f.values ?? [])
      .slice(0, 4)
      .map((v) => `"${v}"`)
      .join(', ') + ((f.values?.length ?? 0) > 4 ? ` +${f.values!.length - 4}` : '');
  switch (t?.kind) {
    case 'none':
      return `${label} ${f.negate ? 'is not detected' : 'is detected'}`;
    case 'version':
      return `${label} ${f.negate ? 'not ' : ''}${f.op} ${f.version}`;
    case 'uniqueness':
      return `${f.negate ? 'Not unique' : 'Unique'} in ${f.scope}`;
    case 'date':
      return `Date ${f.negate ? 'not ' : ''}between ${f.from || '…'} and ${f.to || '…'} (${f.tz})`;
    case 'timetable':
      return `Timetable ${f.negate ? 'outside' : 'within'} schedule (${f.tz})`;
    case 'limit':
      return `Limit ${f.max} clicks per ${f.period}`;
    default:
      return `${label} ${is} ${
        [
          vals,
          f.lists?.length ? `${f.lists.length} list(s)` : '',
          f.geo_profile_ids?.length ? `${f.geo_profile_ids.length} geo profile(s)` : '',
        ]
          .filter(Boolean)
          .join(' + ') || '(empty)'
      }`;
  }
}

export const REDIRECT_LABEL: Record<string, string> = {
  http302: 'HTTP 302',
  meta: 'Meta',
  double_meta: 'Double meta',
  js: 'JS',
  blank_referrer: 'Blank referrer',
  form_submit: 'Form submit',
  iframe: 'Iframe',
  curl: 'CURL',
  remote: 'Remote',
};
export const ACTION_LABEL: Record<string, string> = {
  not_found: '404 Not Found',
  show_text: 'Show text',
  show_html: 'Show HTML',
  do_nothing: 'Do nothing',
  send_to_campaign: 'Send to campaign',
};
