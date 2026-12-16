import type { AccessLevel, PermissionSection, UserRole } from './enums.js';
import { PERMISSION_SECTIONS } from './enums.js';

/** One row of user_permissions. */
export interface SectionPermission {
  level: AccessLevel;
  group_ids: string[];
  resource_ids: string[];
}

export interface PermissionSubject {
  id: string;
  role: UserRole;
  permissions: Partial<Record<PermissionSection, SectionPermission>>;
}

/** What a user may see in one section; the api turns it into a SQL predicate. */
export type Scope =
  | { kind: 'all' }
  | { kind: 'none' }
  | { kind: 'subset'; ids: string[]; groupIds: string[]; createdBy?: string };

/** A resource a permission check is made against. */
export interface ResourceRef {
  id: string;
  group_id?: string | null;
  created_by?: string | null;
}

export type Action = 'read' | 'create' | 'update' | 'delete';

export const NO_ACCESS: SectionPermission = { level: 'none', group_ids: [], resource_ids: [] };

export function sectionPermission(user: PermissionSubject, section: PermissionSection): SectionPermission {
  return user.permissions[section] ?? NO_ACCESS;
}

/**
 * Rows of `section` the user may list (docs/build/08 §2).
 * read_only with no groups means "all, read only"; with groups it is limited to them.
 */
export function scope(user: PermissionSubject, section: PermissionSection): Scope {
  if (user.role === 'admin') return { kind: 'all' };
  const p = sectionPermission(user, section);
  switch (p.level) {
    case 'none':
      return { kind: 'none' };
    case 'full':
      return { kind: 'all' };
    case 'read_only':
      return p.group_ids.length || p.resource_ids.length
        ? { kind: 'subset', ids: p.resource_ids, groupIds: p.group_ids }
        : { kind: 'all' };
    case 'selected':
      return { kind: 'subset', ids: p.resource_ids, groupIds: p.group_ids };
    case 'created_and_selected':
      return { kind: 'subset', ids: p.resource_ids, groupIds: p.group_ids, createdBy: user.id };
  }
}

export function inScope(s: Scope, r: ResourceRef): boolean {
  if (s.kind === 'all') return true;
  if (s.kind === 'none') return false;
  if (s.ids.includes(r.id)) return true;
  if (r.group_id && s.groupIds.includes(r.group_id)) return true;
  return s.createdBy !== undefined && r.created_by === s.createdBy;
}

/** Mutation and read checks. `resource` is omitted for `create`. */
export function can(
  user: PermissionSubject,
  action: Action,
  section: PermissionSection,
  resource?: ResourceRef,
): boolean {
  if (user.role === 'admin') return true;
  const p = sectionPermission(user, section);
  if (action === 'create') return p.level === 'full' || p.level === 'created_and_selected';
  if (!resource) return false;
  const visible = inScope(scope(user, section), resource);
  if (action === 'read') return visible;
  return p.level !== 'read_only' && p.level !== 'none' && visible;
}

/** Sections shown in the sidebar for this user. */
export function visibleSections(user: PermissionSubject): PermissionSection[] {
  return PERMISSION_SECTIONS.filter(
    (s) => user.role === 'admin' || sectionPermission(user, s).level !== 'none',
  );
}
