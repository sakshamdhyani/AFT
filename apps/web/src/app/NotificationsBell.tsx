import * as Menu from '@radix-ui/react-dropdown-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import { formatDateTime } from '../grid/format';

interface Notification {
  id: string;
  level: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

/** Top bar bell: unread count and the latest notifications (export ready, failures...). */
export function NotificationsBell() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api<{ items: Notification[]; unread: number }>('/notifications'),
    refetchInterval: 30_000,
  });
  const markRead = async (ids?: string[]) => {
    await api('/notifications/read', { method: 'POST', body: ids ? { ids } : {} }).catch(() => undefined);
    void qc.invalidateQueries({ queryKey: ['notifications'] });
  };
  const unread = q.data?.unread ?? 0;
  return (
    <Menu.Root onOpenChange={(o) => o && void q.refetch()}>
      <Menu.Trigger
        className="icon-btn bell"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      >
        <Bell size={22} strokeWidth={1.6} />
        {unread > 0 && <span className="bell-badge">{unread > 99 ? '99+' : unread}</span>}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content className="menu notif-pop" align="end" sideOffset={6}>
          <div className="notif-head">
            <strong>Notifications</strong>
            <span className="grow" />
            {unread > 0 && (
              <button
                className="link small"
                onClick={(e) => {
                  e.preventDefault();
                  void markRead();
                }}
              >
                Mark all as read
              </button>
            )}
          </div>
          <div className="notif-list">
            {!q.data?.items.length && <div className="muted small notif-empty">No notifications</div>}
            {q.data?.items.map((n) => (
              <Menu.Item
                key={n.id}
                className={`notif-item ${n.read_at ? '' : 'unread'} lvl-${n.level}`}
                onSelect={() => {
                  if (!n.read_at) void markRead([n.id]);
                  if (n.link) navigate(n.link);
                }}
              >
                <span className="notif-dot" />
                <span className="notif-text">
                  <span className="notif-title">{n.title}</span>
                  {n.body && <span className="notif-body">{n.body}</span>}
                  <span className="notif-time">{formatDateTime(n.created_at)}</span>
                </span>
              </Menu.Item>
            ))}
          </div>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
