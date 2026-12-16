import { useEffect, useState } from 'react';

interface Ready {
  status: 'ok' | 'degraded';
  checks: { db: boolean; redis: boolean };
}

/** Phase 0 placeholder: shows service status. The real app shell (login, sidebar) lands in Phase 1. */
export function App() {
  const [ready, setReady] = useState<Ready | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/admin/api/readyz')
      .then((r) => r.json() as Promise<Ready>)
      .then(setReady)
      .catch((e: unknown) => setError(String(e)));
  }, []);

  const dot = (ok: boolean | undefined) => (
    <span
      style={{
        display: 'inline-block',
        width: 8,
        height: 8,
        borderRadius: 4,
        marginRight: 8,
        background: ok === undefined ? 'var(--text-dim)' : ok ? 'var(--success)' : 'var(--danger)',
      }}
    />
  );

  return (
    <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>
      <div
        style={{
          background: 'var(--panel)',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius)',
          padding: 32,
          minWidth: 320,
        }}
      >
        <div style={{ fontSize: 28, fontWeight: 700, color: 'var(--primary)', marginBottom: 4 }}>AFT</div>
        <div style={{ color: 'var(--text-muted)', marginBottom: 24 }}>Ad tracker · development build</div>
        {error && <div style={{ color: 'var(--danger)' }}>API unreachable: {error}</div>}
        <div style={{ lineHeight: '28px' }}>
          <div>
            {dot(ready ? true : undefined)}API {ready ? 'up' : '…'}
          </div>
          <div>{dot(ready?.checks.db)}PostgreSQL</div>
          <div>{dot(ready?.checks.redis)}Redis</div>
        </div>
      </div>
    </div>
  );
}
