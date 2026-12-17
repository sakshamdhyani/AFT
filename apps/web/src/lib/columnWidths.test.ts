import { describe, expect, it } from 'vitest';
import {
  clamp,
  clearAllWidths,
  columnKeys,
  normalizePath,
  readWidths,
  tableStorageKey,
  writeWidths,
} from './columnWidths';

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() {
    return this.m.size;
  }
  clear() {
    this.m.clear();
  }
  getItem(k: string) {
    return this.m.get(k) ?? null;
  }
  key(i: number) {
    return [...this.m.keys()][i] ?? null;
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
  setItem(k: string, v: string) {
    this.m.set(k, v);
  }
}

describe('column width helpers', () => {
  it('shares one layout across records of the same page', () => {
    expect(normalizePath('/campaigns/12/edit')).toBe('/campaigns/:id/edit');
    expect(normalizePath('/settings/geo/')).toBe('/settings/geo');
    expect(tableStorageKey('/users/3', ['Login', 'Role'])).toBe(
      tableStorageKey('/users/9', ['Login', 'Role']),
    );
    expect(tableStorageKey('/users/3', ['Login'])).not.toBe(tableStorageKey('/users/3', ['Login', 'Role']));
    expect(tableStorageKey('/a', ['x'], 'flows')).toBe('aft.colw:id:flows');
  });

  it('names blank headers by position and trims labels', () => {
    expect(columnKeys(['', '  Name \n', ''])).toEqual(['#0', 'Name', '#2']);
  });

  it('round-trips widths and ignores junk', () => {
    const s = new MemStorage();
    writeWidths(s, 'aft.colw:k', { Name: 200.4, ID: 60 });
    expect(readWidths(s, 'aft.colw:k')).toEqual({ Name: 200, ID: 60 });
    s.setItem('aft.colw:bad', '{"a":"x","b":-1,"c":90}');
    expect(readWidths(s, 'aft.colw:bad')).toEqual({ c: 90 });
    s.setItem('aft.colw:bad', 'not json');
    expect(readWidths(s, 'aft.colw:bad')).toEqual({});
    writeWidths(s, 'aft.colw:k', {});
    expect(s.getItem('aft.colw:k')).toBeNull();
  });

  it('reset clears only layout keys', () => {
    const s = new MemStorage();
    s.setItem('aft.colw:a', '{}');
    s.setItem('aft.split:campaign-editor', '500');
    s.setItem('aft-ui', '{}');
    expect(clearAllWidths(s)).toBe(2);
    expect(s.getItem('aft-ui')).toBe('{}');
  });

  it('clamps, keeping the minimum when the max is smaller', () => {
    expect(clamp(10, 20, 100)).toBe(20);
    expect(clamp(500, 20, 100)).toBe(100);
    expect(clamp(50, 20, 10)).toBe(20);
  });
});
