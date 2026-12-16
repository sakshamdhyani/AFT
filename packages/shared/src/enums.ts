/**
 * Enum values shared by the database, api, router and web.
 * Must match the PostgreSQL enum types in packages/db/migrations/0001_enums.sql
 * (a test in packages/db checks this against a migrated database).
 */
export const ENUMS = {
  entity_state: ['active', 'disabled'],
  group_kind: ['campaign', 'landing', 'offer', 'domain'],
  user_role: ['admin', 'member'],
  flow_type: ['forced', 'regular', 'default'],
  flow_schema: ['landings_offers', 'redirect', 'action'],
  rotation_mode: ['position', 'weight'],
  bind_mode: ['off', 'flows', 'flows_landings', 'flows_landings_offers'],
  cost_model: ['cpc', 'cpuc', 'cpm', 'cpa', 'cps', 'revshare', 'auto', 'none'],
  uniq_method: ['ip', 'ip_ua', 'param'],
  page_type: ['local', 'redirect', 'preload', 'action'],
  redirect_type: [
    'http302',
    'meta',
    'js',
    'blank_referrer',
    'curl',
    'double_meta',
    'form_submit',
    'iframe',
    'remote',
  ],
  action_type: ['send_to_campaign', 'not_found', 'show_text', 'show_html', 'do_nothing'],
  offer_select: ['after_click', 'before_click'],
  payout_type: ['cpa', 'cpc'],
  tracking_method: ['redirect', 'js_script', 'server_client'],
  domain_status: ['awaiting_dns', 'requesting_cert', 'ok', 'error', 'suspended'],
  http_method: ['GET', 'POST'],
  access_level: ['none', 'full', 'read_only', 'selected', 'created_and_selected'],
  cap_capacity: ['increase', 'decrease', 'none'],
  job_status: ['queued', 'running', 'done', 'failed'],
} as const;

export type EnumName = keyof typeof ENUMS;
export type EnumValue<N extends EnumName> = (typeof ENUMS)[N][number];

export type EntityState = EnumValue<'entity_state'>;
export type GroupKind = EnumValue<'group_kind'>;
export type UserRole = EnumValue<'user_role'>;
export type FlowType = EnumValue<'flow_type'>;
export type FlowSchema = EnumValue<'flow_schema'>;
export type RotationMode = EnumValue<'rotation_mode'>;
export type BindMode = EnumValue<'bind_mode'>;
export type CostModel = EnumValue<'cost_model'>;
export type UniqMethod = EnumValue<'uniq_method'>;
export type PageType = EnumValue<'page_type'>;
export type RedirectType = EnumValue<'redirect_type'>;
export type ActionType = EnumValue<'action_type'>;
export type OfferSelect = EnumValue<'offer_select'>;
export type PayoutType = EnumValue<'payout_type'>;
export type TrackingMethod = EnumValue<'tracking_method'>;
export type DomainStatus = EnumValue<'domain_status'>;
export type HttpMethod = EnumValue<'http_method'>;
export type AccessLevel = EnumValue<'access_level'>;
export type CapCapacity = EnumValue<'cap_capacity'>;
export type JobStatus = EnumValue<'job_status'>;

/** Sections that per-user permissions apply to (user_permissions.section). */
export const PERMISSION_SECTIONS = [
  'campaigns',
  'offers',
  'landings',
  'sources',
  'networks',
  'domains',
  'reports',
] as const;
export type PermissionSection = (typeof PERMISSION_SECTIONS)[number];
