import type { AppDeps } from '../deps.js';
import { randomToken } from './tokens.js';

export const SESSION_TTL_MS = 14 * 24 * 3600 * 1000;
/** Sliding expiry is pushed forward at most once a day. */
const SLIDE_AFTER_MS = 24 * 3600 * 1000;
const CACHE_TTL_S = 300;

interface SessionRow {
  user_id: string;
  expires_at: number; // epoch ms
}

const cacheKey = (id: string) => `sess:${id}`;

export async function createSession(
  deps: AppDeps,
  userId: string,
  meta: { ip?: string; userAgent?: string },
): Promise<string> {
  const id = randomToken(32);
  await deps.db
    .insertInto('sessions')
    .values({
      id,
      user_id: userId,
      ip: meta.ip ?? null,
      user_agent: meta.userAgent?.slice(0, 500) ?? null,
      expires_at: new Date(Date.now() + SESSION_TTL_MS),
    })
    .execute();
  return id;
}

/** Returns the user id for a live session, sliding its expiry. Redis is a cache in front of the table. */
export async function resolveSession(deps: AppDeps, id: string): Promise<string | null> {
  let row: SessionRow | null = null;
  const cached = await deps.redis?.get(cacheKey(id)).catch(() => null);
  if (cached) row = JSON.parse(cached) as SessionRow;
  if (!row) {
    const r = await deps.db
      .selectFrom('sessions')
      .select(['user_id', 'expires_at'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (!r) return null;
    row = { user_id: r.user_id, expires_at: new Date(r.expires_at).getTime() };
  }
  const now = Date.now();
  if (row.expires_at <= now) {
    await destroySession(deps, id);
    return null;
  }
  if (row.expires_at - now < SESSION_TTL_MS - SLIDE_AFTER_MS) {
    row.expires_at = now + SESSION_TTL_MS;
    await deps.db
      .updateTable('sessions')
      .set({ expires_at: new Date(row.expires_at) })
      .where('id', '=', id)
      .execute();
  }
  await deps.redis?.set(cacheKey(id), JSON.stringify(row), 'EX', CACHE_TTL_S).catch(() => {});
  return row.user_id;
}

export async function destroySession(deps: AppDeps, id: string): Promise<void> {
  await deps.db.deleteFrom('sessions').where('id', '=', id).execute();
  await deps.redis?.del(cacheKey(id)).catch(() => {});
}

/** Invalidates every session of a user (password change, disable, delete), optionally keeping one. */
export async function destroyUserSessions(deps: AppDeps, userId: string, keep?: string): Promise<void> {
  let q = deps.db.deleteFrom('sessions').where('user_id', '=', userId);
  if (keep) q = q.where('id', '!=', keep);
  const gone = await q.returning('id').execute();
  if (deps.redis && gone.length) await deps.redis.del(...gone.map((g) => cacheKey(g.id))).catch(() => {});
}
