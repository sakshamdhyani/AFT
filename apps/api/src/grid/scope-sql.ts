import type { Scope } from '@aft/shared';

/**
 * Turns a permission scope into a SQL predicate over alias `e` (docs/build/08 §2).
 * Values go into `params`; the returned string only holds placeholders.
 */
export function scopeSql(
  scope: Scope,
  params: unknown[],
  opts: { hasGroup: boolean; hasCreatedBy: boolean },
): string {
  if (scope.kind === 'all') return 'true';
  if (scope.kind === 'none') return 'false';
  const ors: string[] = [];
  if (scope.ids.length) {
    params.push(scope.ids);
    ors.push(`e.id = any($${params.length}::bigint[])`);
  }
  if (opts.hasGroup && scope.groupIds.length) {
    params.push(scope.groupIds);
    ors.push(`e.group_id = any($${params.length}::bigint[])`);
  }
  if (opts.hasCreatedBy && scope.createdBy) {
    params.push(scope.createdBy);
    ors.push(`e.created_by = $${params.length}`);
  }
  return ors.length ? `(${ors.join(' or ')})` : 'false';
}
