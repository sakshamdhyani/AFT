import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client';

/** Per-user page preferences stored through /grid-views/:page (dashboard tiles, trend series...). */
export function useSavedView<T extends Record<string, unknown>>(page: string, defaults: T) {
  const qc = useQueryClient();
  const saved = useQuery({
    queryKey: ['grid-views', page],
    queryFn: () => api<{ state: Partial<T> | null }>(`/grid-views/${page}`).then((r) => r.state ?? {}),
    staleTime: Infinity,
  });
  const [local, setLocal] = useState<Partial<T>>({});
  const value = { ...defaults, ...(saved.data ?? {}), ...local } as T;
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const set = useCallback(
    (patch: Partial<T>) => {
      setLocal((l) => {
        const next = { ...l, ...patch };
        clearTimeout(timer.current);
        timer.current = setTimeout(() => {
          const view = { ...(qc.getQueryData<Partial<T>>(['grid-views', page]) ?? {}), ...next };
          qc.setQueryData(['grid-views', page], view);
          void api(`/grid-views/${page}`, { method: 'PUT', body: { state: view } }).catch(() => undefined);
        }, 600);
        return next;
      });
    },
    [page, qc],
  );
  return { value, set, loading: saved.isLoading };
}
