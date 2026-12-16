import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AppDeps } from '../deps.js';
import { CSRF_COOKIE, SESSION_COOKIE } from '../auth/plugin.js';
import { SESSION_TTL_MS, createSession } from '../auth/sessions.js';
import { randomToken } from '../auth/tokens.js';

/** Creates a new session (fresh id on every login) and sets the session + CSRF cookies. */
export async function startSession(
  deps: AppDeps,
  req: FastifyRequest,
  reply: FastifyReply,
  userId: string,
): Promise<void> {
  const sid = await createSession(deps, userId, { ip: req.ip, userAgent: req.headers['user-agent'] });
  const secure = req.protocol === 'https';
  const maxAge = Math.floor(SESSION_TTL_MS / 1000);
  reply.setCookie(SESSION_COOKIE, sid, { path: '/', httpOnly: true, sameSite: 'strict', secure, maxAge });
  // Readable by the SPA, echoed back in X-CSRF-Token (double submit).
  reply.setCookie(CSRF_COOKIE, randomToken(24), {
    path: '/',
    httpOnly: false,
    sameSite: 'strict',
    secure,
    maxAge,
  });
}

export function clearSessionCookies(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: '/' });
  reply.clearCookie(CSRF_COOKIE, { path: '/' });
}
