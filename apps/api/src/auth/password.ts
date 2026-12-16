import { randomBytes } from 'node:crypto';
import { argon2id, argon2Verify } from 'hash-wasm';

/**
 * argon2id through WebAssembly (hash-wasm). Native argon2 add-ons are avoided on purpose:
 * see README "Notes for this Windows machine". Parameters follow docs/build/08 §3.
 */
const STRONG = { memorySize: 64 * 1024, iterations: 3, parallelism: 1 };
const FAST = { memorySize: 1024, iterations: 1, parallelism: 1 };

export async function hashPassword(password: string, fast = false): Promise<string> {
  return argon2id({
    password,
    salt: randomBytes(16),
    hashLength: 32,
    outputType: 'encoded',
    ...(fast ? FAST : STRONG),
  });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await argon2Verify({ password, hash });
  } catch {
    return false;
  }
}

export const MIN_PASSWORD_LENGTH = 10;

const COMMON = new Set([
  '1234567890',
  '0123456789',
  '12345678910',
  'qwertyuiop',
  'password12',
  'password123',
  'password1234',
  'passw0rd123',
  'iloveyou123',
  'administrator',
  'adminadmin',
  'admin12345',
  'letmein123',
  'welcome123',
  'qwerty12345',
  'abcdefghij',
  '1q2w3e4r5t',
  '1qaz2wsx3edc',
  'aaaaaaaaaa',
  '1111111111',
]);

/** Returns an error message, or null when the password is acceptable. */
export function passwordProblem(password: string, login?: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH)
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower)) return 'This password is too common';
  if (login && lower.includes(login.toLowerCase())) return 'Password must not contain the login';
  return null;
}
