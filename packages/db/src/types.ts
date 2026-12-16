import type { ColumnType, Generated } from 'kysely';
import type { AccessLevel, EntityState, UserRole } from '@aft/shared';

/**
 * Kysely table types. Covers the tables the api uses so far;
 * the rest are added as each phase starts using them.
 */
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type Id = Generated<string>;

export interface UsersTable {
  id: Id;
  login: string;
  password_hash: string;
  role: ColumnType<UserRole, UserRole | undefined, UserRole>;
  language: ColumnType<string, string | undefined, string>;
  timezone: ColumnType<string, string | undefined, string>;
  totp_secret: string | null;
  totp_pending: ColumnType<string | null, string | null | undefined, string | null>;
  totp_last_step: ColumnType<string, string | number | undefined, string | number>;
  recovery_codes: ColumnType<string[], string[] | undefined, string[]>;
  last_login_at: Timestamp | null;
  state: ColumnType<EntityState, EntityState | undefined, EntityState>;
  created_at: Timestamp;
  updated_at: Timestamp;
  deleted_at: Timestamp | null;
}

export interface UserPermissionsTable {
  user_id: string;
  section: string;
  level: AccessLevel;
  group_ids: string[];
  resource_ids: string[];
}

export interface UserHiddenMetricsTable {
  user_id: string;
  metric_key: string;
}

export interface ApiKeysTable {
  id: Id;
  user_id: string;
  name: string;
  prefix: string;
  key_hash: string;
  last_used_at: Timestamp | null;
  created_at: Timestamp;
  revoked_at: Timestamp | null;
}

export interface LoginAttemptsTable {
  key: string;
  failures: ColumnType<number, number | undefined, number>;
  locked_until: Timestamp | null;
  updated_at: Timestamp;
}

export interface SessionsTable {
  id: string;
  user_id: string;
  ip: string | null;
  user_agent: string | null;
  created_at: Timestamp;
  expires_at: Timestamp;
}

export interface SettingsTable {
  key: string;
  value: unknown;
  updated_at: Timestamp;
}

export interface AuditLogTable {
  id: Id;
  user_id: string | null;
  api_key_id: string | null;
  action: string;
  resource: string;
  resource_id: string | null;
  diff: unknown;
  ip: string | null;
  created_at: Timestamp;
}

export interface SchemaMigrationsTable {
  name: string;
  checksum: string;
  applied_at: Timestamp;
}

export interface Database {
  users: UsersTable;
  user_permissions: UserPermissionsTable;
  user_hidden_metrics: UserHiddenMetricsTable;
  api_keys: ApiKeysTable;
  login_attempts: LoginAttemptsTable;
  sessions: SessionsTable;
  settings: SettingsTable;
  audit_log: AuditLogTable;
  schema_migrations: SchemaMigrationsTable;
}
