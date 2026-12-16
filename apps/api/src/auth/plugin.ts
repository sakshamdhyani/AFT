import type { FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { ForbiddenError, UnauthorizedError } from '@aft/config';
import type { AppDeps } from '../deps.js';
import { resolveSession } from './sessions.js';
import { looksLikeApiKey, safeEqual, sha256 } from './tokens.js';
import { loadAuthUser, type AuthUser } from './user.js';

export const SESSION_COOKIE = 'aft_sid';
export const CSRF_COOKIE = 'aft_csrf';
export const CSRF_HEADER = 'x-csrf-token';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const API_KEY_TOUCH_MS = 60_000;

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

/**
 * Resolves `request.user` from an `Api-Key` header or the session cookie, and enforces the
 * double-submit CSRF token on cookie-authenticated mutations (docs/build/03 §1).
 */
export const authPlugin = fp<{ deps: AppDeps }>(async (app, { deps }) => {
  app.decorateRequest('user', null);

  app.addHook('preValidation', async (req) => {
    const apiKey = req.headers['api-key'];
    if (typeof apiKey === 'string' && apiKey) {
      if (!looksLikeApiKey(apiKey)) throw new UnauthorizedError('Invalid API key');
      const row = await deps.db
        .selectFrom('api_keys')
        .select(['id', 'user_id', 'last_used_at'])
        .where('key_hash', '=', sha256(apiKey))
        .where('revoked_at', 'is', null)
        .executeTakeFirst();
      if (!row) throw new UnauthorizedError('Invalid API key');
      const user = await loadAuthUser(deps, row.user_id, 'api_key');
      if (!user) throw new UnauthorizedError('Invalid API key');
      user.api_key_id = row.id;
      req.user = user;
      const last = row.last_used_at ? new Date(row.last_used_at).getTime() : 0;
      if (Date.now() - last > API_KEY_TOUCH_MS) {
        await deps.db
          .updateTable('api_keys')
          .set({ last_used_at: new Date() })
          .where('id', '=', row.id)
          .execute();
      }
      return;
    }

    const sid = req.cookies[SESSION_COOKIE];
    if (!sid) return;
    const userId = await resolveSession(deps, sid);
    if (!userId) return;
    const user = await loadAuthUser(deps, userId, 'session');
    if (!user) return;
    user.session_id = sid;
    req.user = user;

    if (!SAFE_METHODS.has(req.method)) {
      const header = req.headers[CSRF_HEADER];
      const cookie = req.cookies[CSRF_COOKIE];
      if (typeof header !== 'string' || !cookie || !safeEqual(header, cookie)) {
        throw new ForbiddenError('Missing or invalid CSRF token');
      }
    }
  });
});

export function requireUser(req: FastifyRequest): AuthUser {
  if (!req.user) throw new UnauthorizedError();
  return req.user;
}

export async function requireAuth(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  requireUser(req);
}

export async function requireAdmin(req: FastifyRequest, _reply: FastifyReply): Promise<void> {
  if (requireUser(req).role !== 'admin') throw new ForbiddenError('Administrators only');
}
