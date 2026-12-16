import type { ColumnType, Generated } from 'kysely';
import type { AccessLevel, EntityState, UserRole } from '@aft/shared';

/**
 * Kysely table types. Phase 0 covers the tables the api touches first;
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
  sessions: SessionsTable;
  settings: SettingsTable;
  audit_log: AuditLogTable;
  schema_migrations: SchemaMigrationsTable;
}
