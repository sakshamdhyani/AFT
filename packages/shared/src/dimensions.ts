import { SUB_ID_COUNT } from './templates.js';

/**
 * Report dimensions (docs/build/06 §4.2). `rollup` dimensions can be answered from the hourly
 * rollups; the rest need the raw clicks and conversions tables.
 */
export type DimensionGroup = 'Tracking' | 'Time' | 'Geo' | 'Device' | 'Traffic' | 'Sub IDs';

export interface DimensionDef {
  key: string;
  label: string;
  group: DimensionGroup;
  rollup: boolean;
  /** Entity table whose `name` labels the id. */
  entity?: 'campaigns' | 'flows' | 'landings' | 'offers' | 'traffic_sources' | 'affiliate_networks';
  /** Time dimensions can be grouped by but not filtered (use the date range). */
  time?: boolean;
}

const d = (
  key: string,
  label: string,
  group: DimensionGroup,
  rollup = false,
  extra: Partial<DimensionDef> = {},
): DimensionDef => ({ key, label, group, rollup, ...extra });

export const DIMENSIONS: DimensionDef[] = [
  d('campaign', 'Campaign', 'Tracking', true, { entity: 'campaigns' }),
  d('flow', 'Flow', 'Tracking', true, { entity: 'flows' }),
  d('landing', 'Landing page', 'Tracking', true, { entity: 'landings' }),
  d('offer', 'Offer', 'Tracking', true, { entity: 'offers' }),
  d('source', 'Traffic source', 'Tracking', true, { entity: 'traffic_sources' }),
  d('affiliate_network', 'Affiliate network', 'Tracking', true, { entity: 'affiliate_networks' }),
  d('date', 'Date', 'Time', true, { time: true }),
  d('hour', 'Date and hour', 'Time', true, { time: true }),
  d('hour_of_day', 'Hour of day', 'Time', true, { time: true }),
  d('weekday', 'Weekday', 'Time', true, { time: true }),
  d('month', 'Month', 'Time', true, { time: true }),
  d('country', 'Country', 'Geo', true),
  d('region', 'Region', 'Geo'),
  d('city', 'City', 'Geo'),
  d('isp', 'ISP', 'Geo'),
  d('operator', 'Mobile operator', 'Geo'),
  d('connection_type', 'Connection type', 'Geo'),
  d('ip', 'IP', 'Geo'),
  d('device_type', 'Device type', 'Device'),
  d('device_brand', 'Device brand', 'Device'),
  d('device_model', 'Device model', 'Device'),
  d('os', 'OS', 'Device'),
  d('os_version', 'OS version', 'Device'),
  d('browser', 'Browser', 'Device'),
  d('browser_version', 'Browser version', 'Device'),
  d('language', 'Language', 'Device'),
  d('referrer', 'Referrer', 'Traffic'),
  d('site', 'Site', 'Traffic'),
  d('search_engine', 'Search engine', 'Traffic'),
  d('keyword', 'Keyword', 'Traffic'),
  d('external_id', 'External ID', 'Traffic'),
  d('creative_id', 'Creative ID', 'Traffic'),
  d('ad_campaign_id', 'Ad campaign ID', 'Traffic'),
  d('is_bot', 'Is bot', 'Traffic'),
  d('is_unique', 'Is unique (campaign)', 'Traffic'),
  ...Array.from({ length: SUB_ID_COUNT }, (_, i) => d(`sub_id_${i + 1}`, `Sub ID ${i + 1}`, 'Sub IDs')),
];

export const DIMENSION_MAP = new Map(DIMENSIONS.map((x) => [x.key, x]));

export const DIM_OPS = [
  'equals',
  'not_equals',
  'contains',
  'not_contains',
  'starts_with',
  'ends_with',
  'regex',
  'not_regex',
  'in',
  'not_in',
  'is_empty',
  'is_not_empty',
] as const;
export type DimOp = (typeof DIM_OPS)[number];

export const METRIC_OPS = ['>', '>=', '<', '<=', '='] as const;
export type MetricOp = (typeof METRIC_OPS)[number];

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
