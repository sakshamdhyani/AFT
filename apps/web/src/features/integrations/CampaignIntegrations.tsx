import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../api/client';
import { Button, Spinner } from '../../components/ui';
import { AccountModal, StatusMark, useProviders, type Account, type ProviderInfo } from './IntegrationsPage';

/** Campaign editor → Integrations: the ad platform accounts that cover this campaign. */
export function CampaignIntegrations({
  campaignId,
  isAdmin,
}: {
  campaignId: string | null;
  isAdmin: boolean;
}) {
  const qc = useQueryClient();
  const providers = useProviders();
  const [adding, setAdding] = useState<ProviderInfo | null>(null);
  const list = useQuery({
    queryKey: ['integrations', 'campaign', campaignId],
    queryFn: () => api<Account[]>(`/integrations/accounts?campaign_id=${campaignId}`),
    enabled: !!campaignId && isAdmin,
  });
  if (!isAdmin) return <p className="muted">Only administrators manage integrations.</p>;
  if (!campaignId)
    return <p className="muted">Save the campaign first, then link ad platform accounts to it.</p>;
  if (!providers.data || !list.data) return <Spinner />;
  const platforms = providers.data.filter((p) => !p.kinds.includes('dns'));
  return (
    <div className="campaign-integrations">
      {platforms.map((p) => {
        const rows = list.data.filter((a) => a.provider === p.key);
        return (
          <section key={p.key} className="form-section">
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Link to={`/integrations/${p.key}`}>{p.label}</Link>
              <Button style={{ marginLeft: 'auto' }} onClick={() => setAdding(p)}>
                Add account
              </Button>
            </h3>
            {!rows.length ? (
              <p className="muted small">No account covers this campaign.</p>
            ) : (
              <table className="table compact small">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Status</th>
                    <th>Covers</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => (
                    <tr key={a.id}>
                      <td>{a.name}</td>
                      <td>
                        <StatusMark a={a} />
                      </td>
                      <td>
                        {a.campaign_ids.length ? `${a.campaign_ids.length} campaign(s)` : 'All campaigns'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
      {adding && (
        <AccountModal
          def={adding}
          account={null}
          campaignId={campaignId}
          onClose={() => setAdding(null)}
          onSaved={() => {
            setAdding(null);
            void qc.invalidateQueries({ queryKey: ['integrations'] });
          }}
        />
      )}
    </div>
  );
}
