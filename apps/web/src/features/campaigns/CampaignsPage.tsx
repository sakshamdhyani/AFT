import { Link2 } from 'lucide-react';
import { useNavigate } from 'react-router';
import { api } from '../../api/client';
import { errorText, type GridRow } from '../../api/entities';
import { copyText } from '../../components/controls';
import { EntityListPage, type ListConfig } from '../../grid/EntityListPage';
import { toast } from '../../lib/toast';
import { docsUrl } from '../../lib/docs';
import { dateAttrs, notesAttr } from '../catalogue/TrafficSources';

function CopyLink({ r }: { r: GridRow }) {
  return (
    <button
      className="icon-btn tiny"
      aria-label={`Copy link of ${r.name}`}
      title="Copy campaign link"
      onClick={async () => {
        try {
          const l = await api<{ campaign_url_with_params: string }>(`/campaigns/${r.id}/links`);
          await copyText(l.campaign_url_with_params);
        } catch (e) {
          toast.error(errorText(e));
        }
      }}
    >
      <Link2 size={14} />
    </button>
  );
}

/** Campaigns list (docs/AFT-UI-spec.md §4.2); the editor is a full page. */
export function CampaignsPage() {
  const nav = useNavigate();
  const cfg: ListConfig = {
    entity: 'campaigns',
    page: 'campaigns',
    title: 'Campaigns',
    singular: 'Campaign',
    section: 'campaigns',
    groupKind: 'campaign',
    attributes: [
      { key: 'alias', label: 'Alias' },
      { key: 'group', label: 'Group' },
      { key: 'source', label: 'Traffic source' },
      { key: 'domain', label: 'Domain' },
      { key: 'rotation', label: 'Flow rotation' },
      { key: 'cost_model', label: 'Cost model' },
      { key: 'cost_value', label: 'Cost value', align: 'right' },
      { key: 'flows_count', label: 'Flows', align: 'right' },
      { key: 'tracking_method', label: 'Tracking method' },
      ...dateAttrs,
      notesAttr,
    ],
    defaultColumns: [
      'profitability',
      'clicks',
      'conversions',
      'cr_sales',
      'revenue_confirmed',
      'cost',
      'profit_confirmed',
      'roi_confirmed',
      'cpa',
    ],
    defaultPerPage: 250,
    filters: ['source', 'group', 'state'],
    open: (id) => nav(id ? `/campaigns/${id}/general` : '/campaigns/new/general'),
    rowIcons: (r) => <CopyLink r={r} />,
    help: docsUrl('campaigns.md'),
  };
  return <EntityListPage cfg={cfg} />;
}
