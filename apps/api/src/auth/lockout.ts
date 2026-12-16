import type { AppDeps } from '../deps.js';

/** 5 failures → locked 1 min, doubling per further failure up to 1 h; keyed by login + IP (docs/build/08 §3). */
export const FREE_ATTEMPTS = 5;
const BASE_LOCK_MS = 60_000;
const MAX_LOCK_MS = 3_600_000;

export const lockKey = (login: string, ip: string) => `${login.toLowerCase()}|${ip}`;

export function lockDuration(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0;
  return Math.min(BASE_LOCK_MS * 2 ** (failures - FREE_ATTEMPTS), MAX_LOCK_MS);
}

/** Milliseconds until the key may try again (0 = allowed). */
export async function lockedFor(deps: AppDeps, key: string): Promise<number> {
  const r = await deps.db
    .selectFrom('login_attempts')
    .select('locked_until')
    .where('key', '=', key)
    .executeTakeFirst();
  if (!r?.locked_until) return 0;
  return Math.max(0, new Date(r.locked_until).getTime() - Date.now());
}

export async function recordFailure(deps: AppDeps, key: string): Promise<void> {
  const r = await deps.db
    .insertInto('login_attempts')
    .values({ key, failures: 1 })
    .onConflict((oc) =>
      oc
        .column('key')
        .doUpdateSet((eb) => ({ failures: eb('login_attempts.failures', '+', 1), updated_at: new Date() })),
    )
    .returning('failures')
    .executeTakeFirstOrThrow();
  const ms = lockDuration(r.failures);
  if (ms > 0) {
    await deps.db
      .updateTable('login_attempts')
      .set({ locked_until: new Date(Date.now() + ms) })
      .where('key', '=', key)
      .execute();
  }
}

export async function clearFailures(deps: AppDeps, key: string): Promise<void> {
  await deps.db.deleteFrom('login_attempts').where('key', '=', key).execute();
}
