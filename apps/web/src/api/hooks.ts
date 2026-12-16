import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from './client';
import type { ApiKey, Branding, Me, SectionPermission, User, UserDetail, UserListItem } from './types';

export const keys = {
  me: ['me'] as const,
  setup: ['setup'] as const,
  branding: ['branding'] as const,
  users: ['users'] as const,
  user: (id: string) => ['users', id] as const,
  apiKeys: (userId: string) => ['users', userId, 'api-keys'] as const,
};

export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return await api<Me>('/auth/me');
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export const useSetupStatus = () =>
  useQuery({ queryKey: keys.setup, queryFn: () => api<{ needs_setup: boolean }>('/setup/status') });

export const useBranding = () =>
  useQuery({
    queryKey: keys.branding,
    queryFn: () => api<Branding>('/settings/branding'),
    staleTime: 300_000,
  });

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { login: string; password: string; code?: string }) =>
      api<Me>('/auth/login', { method: 'POST', body }),
    onSuccess: (me) => qc.setQueryData(keys.me, me),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST' }),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(keys.me, null);
    },
  });
}

export function useSetup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { setup_token: string; login: string; password: string }) =>
      api('/setup', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries(),
  });
}

export function useUpdateMe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      language?: string;
      timezone?: string;
      current_password?: string;
      new_password?: string;
    }) => api<Me>('/auth/me', { method: 'PATCH', body }),
    onSuccess: (me) => qc.setQueryData(keys.me, me),
  });
}

export const useUsers = () =>
  useQuery({ queryKey: keys.users, queryFn: () => api<{ items: UserListItem[]; total: number }>('/users') });

export const useUser = (id: string | null) =>
  useQuery({ queryKey: keys.user(id ?? ''), queryFn: () => api<UserDetail>(`/users/${id}`), enabled: !!id });

export function useSaveUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      id?: string;
      fields: Partial<User> & { password?: string };
      permissions: SectionPermission[];
      hidden_metrics: string[];
    }) => {
      const user = v.id
        ? await api<UserDetail>(`/users/${v.id}`, { method: 'PATCH', body: v.fields })
        : await api<UserDetail>('/users', { method: 'POST', body: v.fields });
      await api(`/users/${user.id}/permissions`, { method: 'PUT', body: v.permissions });
      return api<UserDetail>(`/users/${user.id}/hidden-metrics`, { method: 'PUT', body: v.hidden_metrics });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.users }),
  });
}

export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/users/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.users }),
  });
}

export const useApiKeys = (userId: string | null) =>
  useQuery({
    queryKey: keys.apiKeys(userId ?? ''),
    queryFn: () => api<{ items: ApiKey[] }>(`/users/${userId}/api-keys`),
    enabled: !!userId,
  });

export function useCreateApiKey(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) =>
      api<ApiKey & { key: string }>(`/users/${userId}/api-keys`, { method: 'POST', body: { name } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.apiKeys(userId) });
      void qc.invalidateQueries({ queryKey: keys.users });
    },
  });
}

export function useRevokeApiKey(userId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`/api-keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.apiKeys(userId) });
      void qc.invalidateQueries({ queryKey: keys.users });
    },
  });
}
