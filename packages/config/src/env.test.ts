import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';
import { NotFoundError, ValidationError, isAppError } from './errors.js';

describe('parseEnv', () => {
  it('applies defaults', () => {
    const env = parseEnv({});
    expect(env.NODE_ENV).toBe('development');
    expect(env.API_PORT).toBe(4000);
    expect(env.ADMIN_PATH).toBe('/admin');
    expect(env.ROUTER_WORKERS).toBe('auto');
  });

  it('coerces numbers', () => {
    const env = parseEnv({ API_PORT: '5000', ROUTER_WORKERS: '4' });
    expect(env.API_PORT).toBe(5000);
    expect(env.ROUTER_WORKERS).toBe(4);
  });

  it('rejects bad values with a readable message', () => {
    expect(() => parseEnv({ API_PORT: 'abc' })).toThrow(/API_PORT/);
  });

  it('requires secrets in production', () => {
    expect(() => parseEnv({ NODE_ENV: 'production' })).toThrow(/APP_SECRET/);
  });
});

describe('errors', () => {
  it('carry status and code', () => {
    const e = new NotFoundError('Campaign');
    expect(e.statusCode).toBe(404);
    expect(e.code).toBe('not_found');
    expect(e.message).toBe('Campaign not found');
    expect(isAppError(new ValidationError())).toBe(true);
    expect(isAppError(new Error('x'))).toBe(false);
  });
});

describe('resolveDataDir', () => {
  it('resolves relative paths from the workspace root, not the app folder', async () => {
    const { resolveDataDir } = await import('./env.js');
    const path = await import('node:path');
    const root = path.resolve(import.meta.dirname, '../../..');
    expect(resolveDataDir('./data', path.join(root, 'apps', 'router'))).toBe(path.join(root, 'data'));
    expect(resolveDataDir(path.join(root, 'x'), path.join(root, 'apps'))).toBe(path.join(root, 'x'));
  });
});
