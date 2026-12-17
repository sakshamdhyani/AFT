/** Pure helpers behind resizable table columns and split panes (no DOM), so they can be unit tested. */

export const MIN_COL_WIDTH = 48;
const PREFIX = 'aft.colw:';

/** Collapse ids out of a route so /campaigns/12/edit and /campaigns/40/edit share one layout. */
export function normalizePath(pathname: string): string {
  return (
    pathname
      .split('/')
      .map((seg) => (/^\d+$/.test(seg) || /^[0-9a-f-]{20,}$/i.test(seg) ? ':id' : seg))
      .join('/')
      .replace(/\/+$/, '') || '/'
  );
}

/** One header label per column; blank headers (checkbox, menu) are named by position. */
export function columnKeys(labels: string[]): string[] {
  return labels.map((l, i) => {
    const t = l.replace(/\s+/g, ' ').trim();
    return t ? t : `#${i}`;
  });
}

/** Storage key for one table: its page plus its header labels (or an explicit id). */
export function tableStorageKey(pathname: string, keys: string[], explicitId?: string | null): string {
  return PREFIX + (explicitId ? `id:${explicitId}` : `${normalizePath(pathname)}|${keys.join('␟')}`);
}

export const clamp = (v: number, min: number, max: number) => Math.min(Math.max(v, min), Math.max(min, max));

export type WidthMap = Record<string, number>;

export function readWidths(storage: Pick<Storage, 'getItem'> | undefined, key: string): WidthMap {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: WidthMap = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>))
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.round(v);
    return out;
  } catch {
    return {};
  }
}

export function writeWidths(
  storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined,
  key: string,
  widths: WidthMap,
): void {
  try {
    if (Object.keys(widths).length === 0) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(widths));
  } catch {
    /* storage full or blocked: widths just don't persist */
  }
}

/** Remove every saved table layout (the "reset all" action). Returns how many were cleared. */
export function clearAllWidths(storage: Storage | undefined): number {
  if (!storage) return 0;
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && (k.startsWith(PREFIX) || k.startsWith(SPLIT_PREFIX))) keys.push(k);
  }
  for (const k of keys) storage.removeItem(k);
  return keys.length;
}

export const SPLIT_PREFIX = 'aft.split:';
