import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * A secret from the environment, or in development a random one kept in DATA_DIR so the api,
 * router and worker (which share DATA_DIR) agree on it. Production requires the env value.
 */
function devSecret(dataDir: string, name: string): string {
  const file = path.join(dataDir, name);
  if (!existsSync(file)) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  }
  return readFileSync(file, 'utf8').trim();
}

/** Signs LP tokens and the domain check answer (APP_SECRET). */
export function appSecret(dataDir: string, value: string | undefined = process.env.APP_SECRET): string {
  return value || devSecret(dataDir, '.dev-secret');
}

/** Key for secrets stored in the database, such as geo DB tokens (ENCRYPTION_KEY). */
export function encryptionKey(
  dataDir: string,
  value: string | undefined = process.env.ENCRYPTION_KEY,
): Buffer {
  return createHash('sha256')
    .update(value || devSecret(dataDir, '.dev-encryption-key'))
    .digest();
}

/** AES-256-GCM; output is `v1.<iv>.<tag>.<data>` in base64url. */
export function encryptText(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), data]
    .map((x) => (typeof x === 'string' ? x : x.toString('base64url')))
    .join('.');
}

/** Returns null when the text was not made with this key (or is not encrypted). */
export function decryptText(text: string, key: Buffer): string | null {
  const [v, iv, tag, data] = text.split('.');
  if (v !== 'v1' || !iv || !tag || data === undefined) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Answer the router gives to `/.well-known/aft-check/<nonce>`, so the worker knows a domain reaches this server. */
export function domainCheckAnswer(secret: string, nonce: string): string {
  return createHmac('sha256', secret).update(`aft-check:${nonce}`).digest('hex');
}
