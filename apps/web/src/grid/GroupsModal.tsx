import { Check, Pencil, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { errorText, useGroupMutations, useGroups, type GroupKind } from '../api/entities';
import { Modal } from '../components/Modal';
import { Button, Spinner } from '../components/ui';
import { toast } from '../lib/toast';

/** Groups modal (docs/AFT-UI-spec.md §2.3): ID, Name (rename inline), Count (filters the list), delete. */
export function GroupsModal({
  kind,
  onClose,
  onFilter,
  canManage,
}: {
  kind: GroupKind;
  onClose: () => void;
  onFilter: (groupId: string) => void;
  canManage: boolean;
}) {
  const groups = useGroups(kind);
  const m = useGroupMutations(kind);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);

  const add = () => {
    if (!name.trim()) return;
    m.create.mutate(name.trim(), {
      onSuccess: () => setName(''),
      onError: (e) => toast.error(errorText(e)),
    });
  };

  return (
    <Modal open onClose={onClose} title="Groups" width={560}>
      {canManage && (
        <div className="inline-form" style={{ marginBottom: 14 }}>
          <input
            className="input"
            placeholder="New group name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && add()}
            aria-label="New group name"
          />
          <Button variant="primary" onClick={add} disabled={!name.trim() || m.create.isPending}>
            Add
          </Button>
        </div>
      )}
      {groups.isLoading ? (
        <Spinner />
      ) : !groups.data?.length ? (
        <p className="muted">No groups yet.</p>
      ) : (
        <table className="table grid">
          <thead>
            <tr>
              <th style={{ width: 60 }}>ID</th>
              <th>Name</th>
              <th style={{ width: 80 }}>Count</th>
              {canManage && <th style={{ width: 80 }} />}
            </tr>
          </thead>
          <tbody>
            {groups.data.map((g) => (
              <tr key={g.id}>
                <td className="muted">{g.id}</td>
                <td>
                  {editing?.id === g.id ? (
                    <span className="inline-form">
                      <input
                        className="input input-sm"
                        value={editing.name}
                        autoFocus
                        aria-label="Group name"
                        onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditing(null);
                          if (e.key === 'Enter') {
                            m.rename.mutate(editing, {
                              onSuccess: () => setEditing(null),
                              onError: (err) => toast.error(errorText(err)),
                            });
                          }
                        }}
                      />
                      <button
                        className="icon-btn small"
                        aria-label="Save name"
                        onClick={() =>
                          m.rename.mutate(editing, {
                            onSuccess: () => setEditing(null),
                            onError: (err) => toast.error(errorText(err)),
                          })
                        }
                      >
                        <Check size={15} />
                      </button>
                      <button className="icon-btn small" aria-label="Cancel" onClick={() => setEditing(null)}>
                        <X size={15} />
                      </button>
                    </span>
                  ) : canManage ? (
                    <button className="link" onClick={() => setEditing({ id: g.id, name: g.name })}>
                      {g.name} <Pencil size={12} />
                    </button>
                  ) : (
                    g.name
                  )}
                </td>
                <td>
                  <button
                    className="link"
                    onClick={() => {
                      onFilter(g.id);
                      onClose();
                    }}
                  >
                    {g.count}
                  </button>
                </td>
                {canManage && (
                  <td className="cell-actions">
                    <button
                      className="icon-btn danger"
                      aria-label={`Delete group ${g.name}`}
                      onClick={() => {
                        if (confirm(`Delete group "${g.name}"? Its items stay and lose the group.`)) {
                          m.remove.mutate(g.id, {
                            onSuccess: () => toast.success('Group deleted'),
                            onError: (e) => toast.error(errorText(e)),
                          });
                        }
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}
