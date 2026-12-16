import { Copy, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useApiKeys, useCreateApiKey, useRevokeApiKey } from '../../api/hooks';
import { ApiError } from '../../api/client';
import { Button, Input, Spinner } from '../../components/ui';
import { toast } from '../../lib/toast';

const fmt = (d: string | null) => (d ? new Date(d).toLocaleString() : 'never');

/** List, create (key shown once) and revoke a user's API keys. */
export function ApiKeysPanel({ userId }: { userId: string }) {
  const keys = useApiKeys(userId);
  const create = useCreateApiKey(userId);
  const revoke = useRevokeApiKey(userId);
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(name.trim(), {
      onSuccess: (k) => {
        setFresh(k.key);
        setName('');
      },
      onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Could not create key'),
    });
  };

  return (
    <div className="api-keys">
      {fresh && (
        <div className="notice">
          <div>Copy this key now. It will not be shown again.</div>
          <div className="copy-field">
            <code>{fresh}</code>
            <button
              type="button"
              className="icon-btn"
              aria-label="Copy key"
              onClick={() => void navigator.clipboard.writeText(fresh).then(() => toast.success('Copied'))}
            >
              <Copy size={16} />
            </button>
          </div>
        </div>
      )}
      {keys.isLoading ? (
        <Spinner />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Key</th>
              <th>Created</th>
              <th>Last used</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {keys.data?.items.length === 0 && (
              <tr>
                <td colSpan={5} className="muted">
                  No API keys
                </td>
              </tr>
            )}
            {keys.data?.items.map((k) => (
              <tr key={k.id}>
                <td>{k.name}</td>
                <td>
                  <code>aft_{k.prefix}_…</code>
                </td>
                <td>{fmt(k.created_at)}</td>
                <td>{fmt(k.last_used_at)}</td>
                <td className="cell-actions">
                  <button
                    type="button"
                    className="icon-btn danger"
                    aria-label={`Revoke ${k.name}`}
                    onClick={() => {
                      if (confirm(`Revoke the API key "${k.name}"? Scripts using it stop working.`)) {
                        revoke.mutate(k.id, { onSuccess: () => toast.success('API key revoked') });
                      }
                    }}
                  >
                    <Trash2 size={16} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="inline-form" onSubmit={submit}>
        <Input
          placeholder="Key name, e.g. reporting script"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button variant="primary" type="submit" disabled={!name.trim() || create.isPending}>
          Create key
        </Button>
      </form>
    </div>
  );
}
