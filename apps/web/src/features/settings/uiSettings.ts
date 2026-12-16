import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';

/** Settings every signed-in user's screens follow (autosave, report defaults). */
export interface UiSettings {
  campaign_autosave: boolean;
  report_display: 'tree' | 'table';
  report_conversion_date: 'click' | 'conversion';
}

export function useUiSettings() {
  return useQuery({
    queryKey: ['settings', 'ui'],
    queryFn: () => api<UiSettings>('/settings/ui'),
    staleTime: 60_000,
  });
}
