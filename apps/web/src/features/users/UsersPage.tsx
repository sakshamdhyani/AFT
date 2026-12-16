import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useDeleteUser, useUsers } from '../../api/hooks';
import { ApiError } from '../../api/client';
import { useCurrentUser } from '../../app/AppRoutes';
import { Modal } from '../../components/Modal';
import { Button, PageHeader, Spinner } from '../../components/ui';
import { languageLabel } from '../../lib/timezones';
import { toast } from '../../lib/toast';
import { ApiKeysPanel } from './ApiKeysPanel';
import { UserEditor } from './UserEditor';

/** Users list (docs/AFT-UI-spec.md §4.15). */
export function UsersPage() {
  const me = useCurrentUser();
  const users = useUsers();
  const del = useDeleteUser();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [keysFor, setKeysFor] = useState<{ id: string; login: string } | null>(null);

  return (
    <>
      <PageHeader title="Users" />
      <div className="toolbar">
        <Button variant="primary" onClick={() => setEditing('new')}>
          Create
        </Button>
      </div>
      {users.isLoading ? (
        <Spinner />
      ) : (
        <table className="table grid">
          <thead>
            <tr>
              <th>Username</th>
              <th>Role</th>
              <th>Language</th>
              <th>Time zone</th>
              <th>API keys</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {users.data?.items.map((u) => (
              <tr key={u.id} className={u.state === 'disabled' ? 'row-disabled' : ''}>
                <td>
                  <button className="link" onClick={() => setEditing(u.id)}>
                    {u.login}
                  </button>
                  {u.state === 'disabled' && <span className="badge">disabled</span>}
                </td>
                <td>{u.role === 'admin' ? 'Administrator' : 'Member'}</td>
                <td>{languageLabel(u.language)}</td>
                <td>{u.timezone}</td>
                <td>
                  <button className="link" onClick={() => setKeysFor({ id: u.id, login: u.login })}>
                    Manage
                  </button>
                  {u.api_keys > 0 && <span className="badge">{u.api_keys}</span>}
                </td>
                <td className="cell-actions">
                  {u.id !== me.user.id && u.role !== 'admin' && (
                    <button
                      className="icon-btn danger"
                      aria-label={`Delete ${u.login}`}
                      onClick={() => {
                        if (confirm(`Delete user "${u.login}"? Their sessions and API keys stop working.`)) {
                          del.mutate(u.id, {
                            onSuccess: () => toast.success('User deleted'),
                            onError: (e) =>
                              toast.error(e instanceof ApiError ? e.message : 'Could not delete'),
                          });
                        }
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && <UserEditor userId={editing} me={me} onClose={() => setEditing(null)} />}
      {keysFor && (
        <Modal open onClose={() => setKeysFor(null)} title={`API keys: ${keysFor.login}`} width={720}>
          <ApiKeysPanel userId={keysFor.id} />
        </Modal>
      )}
    </>
  );
}
