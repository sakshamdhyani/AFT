import type {
  AccessLevel,
  PermissionSection,
  PermissionSubject,
  SectionPermission,
  UserRole,
} from '@aft/shared';
import { PERMISSION_SECTIONS } from '@aft/shared';
import type { AppDeps } from '../deps.js';

/** The signed-in user as route handlers see it. */
export interface AuthUser extends PermissionSubject {
  id: string;
  login: string;
  role: UserRole;
  language: string;
  timezone: string;
  totp_enabled: boolean;
  hidden_metrics: string[];
  via: 'session' | 'api_key';
  session_id?: string;
  api_key_id?: string;
}

/** Loads an active user with permissions and hidden metrics; null when missing or disabled. */
export async function loadAuthUser(
  deps: AppDeps,
  userId: string,
  via: AuthUser['via'],
): Promise<AuthUser | null> {
  const u = await deps.db
    .selectFrom('users')
    .select(['id', 'login', 'role', 'language', 'timezone', 'totp_secret'])
    .where('id', '=', userId)
    .where('state', '=', 'active')
    .where('deleted_at', 'is', null)
    .executeTakeFirst();
  if (!u) return null;
  const { totp_secret, ...rest } = u;
  const [perms, hidden] = await Promise.all([
    deps.db
      .selectFrom('user_permissions')
      .select(['section', 'level', 'group_ids', 'resource_ids'])
      .where('user_id', '=', userId)
      .execute(),
    deps.db.selectFrom('user_hidden_metrics').select('metric_key').where('user_id', '=', userId).execute(),
  ]);
  return {
    ...rest,
    totp_enabled: !!totp_secret,
    permissions: permissionsFromRows(perms),
    hidden_metrics: hidden.map((h) => h.metric_key),
    via,
  };
}

export function permissionsFromRows(
  rows: { section: string; level: AccessLevel; group_ids: string[]; resource_ids: string[] }[],
): Partial<Record<PermissionSection, SectionPermission>> {
  const out: Partial<Record<PermissionSection, SectionPermission>> = {};
  for (const r of rows) {
    if ((PERMISSION_SECTIONS as readonly string[]).includes(r.section)) {
      out[r.section as PermissionSection] = {
        level: r.level,
        group_ids: r.group_ids.map(String),
        resource_ids: r.resource_ids.map(String),
      };
    }
  }
  return out;
}
