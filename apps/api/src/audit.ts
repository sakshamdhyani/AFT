import type { FastifyRequest } from 'fastify';
import type { AppDeps } from './deps.js';

const SECRET_KEYS = new Set([
  'password',
  'password_hash',
  'key_hash',
  'totp_secret',
  'token',
  'api_key',
  'key',
]);

/** Removes secrets from an audit diff, recursively. */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, SECRET_KEYS.has(k) ? '[redacted]' : redact(v)]),
    );
  }
  return value;
}

export interface AuditEntry {
  action: string; // create | update | delete | restore | login | logout | ...
  resource: string; // 'user', 'api_key', 'campaign', ...
  resource_id?: string | null;
  before?: unknown;
  after?: unknown;
  /** For events before a user is attached to the request (login). */
  user_id?: string | null;
}

/** Writes one audit_log row (docs/build/08 §5). Every api mutation calls this. */
export async function audit(deps: AppDeps, req: FastifyRequest, e: AuditEntry): Promise<void> {
  const diff =
    e.before === undefined && e.after === undefined ? null : redact({ before: e.before, after: e.after });
  await deps.db
    .insertInto('audit_log')
    .values({
      user_id: e.user_id ?? req.user?.id ?? null,
      api_key_id: req.user?.api_key_id ?? null,
      action: e.action,
      resource: e.resource,
      resource_id: e.resource_id ?? null,
      diff: diff === null ? null : JSON.stringify(diff),
      ip: req.ip,
    })
    .execute();
}
