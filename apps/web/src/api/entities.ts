import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, API_BASE, ApiError } from './client';

/** Catalogue entities served by the generic CRUD routes (docs/build/03 §3). */
export type EntityPath = 'traffic-sources' | 'affiliate-networks' | 'offers' | 'landings' | 'campaigns';
export type GroupKind = 'campaign' | 'landing' | 'offer' | 'domain';
export type PageType = 'local' | 'redirect' | 'preload' | 'action';

export interface MetricInfo {
  key: string;
  label: string;
  kind: 'base' | 'derived' | 'custom';
  format: 'number' | 'percent' | 'money';
  decimals: number;
  colorize: 'sign' | 'positive' | null;
  description: string | null;
}

export interface GridRange {
  from: string;
  to: string;
  tz: string;
}

export interface GridRequest {
  range?: GridRange;
  columns: string[];
  filters: Record<string, string | number | undefined>;
  sort: { column: string; dir: 'asc' | 'desc' }[];
  page: number;
  per_page: number;
}

export type GridRow = Record<string, unknown> & { id: string; name: string; state: 'active' | 'disabled' };

export interface GridResponse {
  rows: GridRow[];
  totals: Record<string, unknown>;
  total: number;
}

export interface Option {
  id: string;
  name: string;
  state?: string;
}

export interface Group {
  id: string;
  name: string;
  count: number;
}

export type Entity = Record<string, unknown> & {
  id: string;
  name: string;
  state: 'active' | 'disabled';
  notes: string | null;
};

export const entityKeys = {
  all: (e: EntityPath) => [e] as const,
  grid: (e: EntityPath, req: GridRequest) => [e, 'grid', req] as const,
  one: (e: EntityPath, id: string) => [e, 'one', id] as const,
  options: (e: EntityPath, search: string) => [e, 'options', search] as const,
  groups: (kind: GroupKind) => ['groups', kind] as const,
  metrics: ['metrics'] as const,
};

export const useMetrics = () =>
  useQuery({
    queryKey: entityKeys.metrics,
    queryFn: () => api<{ items: MetricInfo[] }>('/reports/metrics').then((r) => r.items),
    staleTime: 300_000,
  });

export const useGrid = (entity: EntityPath, req: GridRequest, enabled = true) =>
  useQuery({
    queryKey: entityKeys.grid(entity, req),
    queryFn: () => api<GridResponse>(`/${entity}/grid`, { method: 'POST', body: req }),
    placeholderData: keepPreviousData,
    enabled,
  });

export const useEntity = <T extends Entity = Entity>(entity: EntityPath, id: string | null) =>
  useQuery({
    queryKey: entityKeys.one(entity, id ?? ''),
    queryFn: () => api<T>(`/${entity}/${id}`),
    enabled: !!id,
  });

export const useOptions = (entity: EntityPath, search: string, enabled = true) =>
  useQuery({
    queryKey: entityKeys.options(entity, search),
    queryFn: () =>
      api<{ items: Option[] }>(`/${entity}/options?search=${encodeURIComponent(search)}`).then(
        (r) => r.items,
      ),
    enabled,
    staleTime: 10_000,
  });

export const useGroups = (kind: GroupKind | undefined) =>
  useQuery({
    queryKey: entityKeys.groups(kind ?? 'campaign'),
    queryFn: () => api<{ items: Group[] }>(`/groups?kind=${kind}`).then((r) => r.items),
    enabled: !!kind,
  });

function useInvalidate(entity: EntityPath) {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: entityKeys.all(entity) });
    void qc.invalidateQueries({ queryKey: ['groups'] });
    // Offer counts on networks depend on offers.
    if (entity === 'offers') void qc.invalidateQueries({ queryKey: entityKeys.all('affiliate-networks') });
  };
}

export function useSaveEntity<T extends Entity = Entity>(entity: EntityPath) {
  const invalidate = useInvalidate(entity);
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: Record<string, unknown> }) =>
      id
        ? api<T>(`/${entity}/${id}`, { method: 'PATCH', body })
        : api<T>(`/${entity}`, { method: 'POST', body }),
    onSuccess: invalidate,
  });
}

export function useEntityAction(entity: EntityPath) {
  const invalidate = useInvalidate(entity);
  return useMutation({
    mutationFn: (
      a:
        | { kind: 'delete'; id: string }
        | { kind: 'clone'; id: string }
        | { kind: 'bulk'; ids: string[]; action: string; group_id?: string | null },
    ) => {
      if (a.kind === 'delete') return api(`/${entity}/${a.id}`, { method: 'DELETE' });
      if (a.kind === 'clone') return api(`/${entity}/${a.id}/clone`, { method: 'POST' });
      return api(`/${entity}/bulk`, {
        method: 'POST',
        body: { ids: a.ids, action: a.action, group_id: a.group_id },
      });
    },
    onSuccess: invalidate,
  });
}

export function useGroupMutations(kind: GroupKind) {
  const qc = useQueryClient();
  const done = () => {
    void qc.invalidateQueries({ queryKey: ['groups'] });
    void qc.invalidateQueries({ queryKey: ['offers'] });
    void qc.invalidateQueries({ queryKey: ['landings'] });
  };
  return {
    create: useMutation({
      mutationFn: (name: string) => api<Group>('/groups', { method: 'POST', body: { kind, name } }),
      onSuccess: done,
    }),
    rename: useMutation({
      mutationFn: (v: { id: string; name: string }) =>
        api<Group>(`/groups/${v.id}`, { method: 'PATCH', body: { name: v.name } }),
      onSuccess: done,
    }),
    remove: useMutation({
      mutationFn: (id: string) => api(`/groups/${id}`, { method: 'DELETE' }),
      onSuccess: done,
    }),
  };
}

/** Multipart ZIP upload for local landings and offers. */
export async function uploadZip(entity: EntityPath, id: string, file: File) {
  const fd = new FormData();
  fd.append('file', file);
  const csrf = document.cookie
    .split('; ')
    .find((c) => c.startsWith('aft_csrf='))
    ?.slice(9);
  const res = await fetch(`${API_BASE}/${entity}/${id}/upload`, {
    method: 'POST',
    body: fd,
    credentials: 'same-origin',
    headers: csrf ? { 'X-CSRF-Token': csrf } : {},
  });
  const data = (await res.json()) as {
    error?: { code: string; message: string };
    files?: number;
    skipped?: string[];
  };
  if (!res.ok)
    throw new ApiError(res.status, data.error?.code ?? 'error', data.error?.message ?? 'Upload failed');
  return data as { files: number; skipped: string[]; folder: string };
}

/** Field errors from a 422 response (`details` is either {fields} or a plain field map). */
export function fieldErrors(e: unknown): Record<string, string> {
  if (!(e instanceof ApiError) || !e.details) return {};
  const d = e.details as Record<string, unknown>;
  const src = (d.fields as Record<string, string> | undefined) ?? d;
  return Object.fromEntries(Object.entries(src).filter(([, v]) => typeof v === 'string')) as Record<
    string,
    string
  >;
}

export const errorText = (e: unknown, fallback = 'Something went wrong') =>
  e instanceof ApiError ? e.message : fallback;
