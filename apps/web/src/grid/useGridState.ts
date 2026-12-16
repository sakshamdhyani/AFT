import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../api/client';
import type { RangeState } from '../lib/dates';

/** Everything a list page keeps in the URL (`?s=`), so a view can be bookmarked or shared. */
export interface GridState {
  columns: string[];
  widths: Record<string, number>;
  sort: { column: string; dir: 'asc' | 'desc' } | null;
  filters: Record<string, string>;
  search: string;
  range: RangeState;
  page: number;
  per_page: number;
}

/** Parts saved per user as the page's default view (grid_views). */
const VIEW_KEYS = ['columns', 'widths', 'sort', 'range', 'per_page'] as const;

export function encodeState(s: Partial<GridState>): string {
  const bytes = new TextEncoder().encode(JSON.stringify(s));
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeState(v: string | null): Partial<GridState> {
  if (!v) return {};
  try {
    const bin = atob(v.replace(/-/g, '+').replace(/_/g, '/'));
    const json = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
    const o = JSON.parse(json) as unknown;
    return o && typeof o === 'object' ? (o as Partial<GridState>) : {};
  } catch {
    return {};
  }
}

export function useGridState(page: string, defaults: GridState) {
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const saved = useQuery({
    queryKey: ['grid-views', page],
    queryFn: () =>
      api<{ state: Partial<GridState> | null }>(`/grid-views/${page}`).then((r) => r.state ?? {}),
    staleTime: Infinity,
  });
  const raw = params.get('s');
  const state = useMemo<GridState>(
    () => ({ ...defaults, ...(saved.data ?? {}), ...decodeState(raw) }),
    // defaults is a constant per page
    [raw, saved.data],
  );

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const set = useCallback(
    (patch: Partial<GridState>) => {
      const next = { ...state, ...patch };
      setParams(
        (p) => {
          const n = new URLSearchParams(p);
          n.set('s', encodeState(next));
          return n;
        },
        { replace: true },
      );
      if (VIEW_KEYS.some((k) => k in patch)) {
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          const view = Object.fromEntries(VIEW_KEYS.map((k) => [k, next[k]]));
          qc.setQueryData(['grid-views', page], view);
          void api(`/grid-views/${page}`, { method: 'PUT', body: { state: view } }).catch(() => undefined);
        }, 800);
      }
    },
    [state, setParams, page, qc],
  );

  const reset = useCallback(() => {
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.set('s', encodeState({ ...defaults, filters: state.filters, search: state.search }));
        return n;
      },
      { replace: true },
    );
    qc.setQueryData(['grid-views', page], {});
    void api(`/grid-views/${page}`, { method: 'PUT', body: { state: {} } }).catch(() => undefined);
  }, [setParams, page, state.filters, state.search, defaults, qc]);

  return { state, set, reset, ready: !saved.isLoading };
}
