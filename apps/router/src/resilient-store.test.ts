import { describe, expect, it, vi } from 'vitest';
import { MemoryStore, type ClickStore } from '@aft/engine';
import { ResilientStore } from './resilient-store.js';

describe('ResilientStore', () => {
  it('answers from memory when the primary store rejects, and warns once', async () => {
    const down = new Proxy({} as ClickStore, {
      get: () => () => Promise.reject(new Error('Stream isn’t writeable')),
    });
    const warn = vi.fn();
    const s = new ResilientStore(down, new MemoryStore(), warn);
    expect(await s.firstSeen(['a'], 60)).toEqual([true]);
    expect(await s.firstSeen(['a'], 60)).toEqual([false]);
    expect(await s.incr('n', 60)).toBe(1);
    expect(await s.get('n')).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('uses the primary store while it works', async () => {
    const primary = new MemoryStore();
    const fallback = new MemoryStore();
    const s = new ResilientStore(primary, fallback);
    await s.incr('k', 60);
    expect(await primary.get('k')).toBe(1);
    expect(await fallback.get('k')).toBe(0);
  });
});
