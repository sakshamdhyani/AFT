import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronsDownUp,
  ChevronsUpDown,
  GripVertical,
  RefreshCw,
  Scale,
  Star,
  Trash2,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText } from '../../api/entities';
import { Checkbox } from '../../components/controls';
import { DateRangePicker } from '../../components/DateRangePicker';
import { Button } from '../../components/ui';
import { resolveRange, type RangeState } from '../../lib/dates';
import { toast } from '../../lib/toast';
import { ACTION_LABEL, REDIRECT_LABEL, filterSummary, type Flow } from './flowTypes';
import { AddFlowButton, FlowEditor } from './FlowEditor';

const TYPE_ORDER = { forced: 0, regular: 1, default: 2 } as const;

/** Right pane of the campaign editor: the flow list (docs/AFT-UI-spec.md §4.3). */
export function FlowsPane({
  campaignId,
  rotation,
  tz,
  editable,
}: {
  campaignId: string;
  rotation: 'position' | 'weight';
  tz: string;
  editable: boolean;
}) {
  const qc = useQueryClient();
  const [range, setRange] = useState<RangeState>({ preset: 'today' });
  const [editing, setEditing] = useState<{ flow: Flow | null; type: Flow['type'] } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [collapsed, setCollapsed] = useState(false);
  const [drag, setDrag] = useState<string | null>(null);
  const r = resolveRange(range, tz);
  const q = r
    ? `?from=${encodeURIComponent(new Date(`${r.from}T00:00:00`).toISOString())}&to=${encodeURIComponent(new Date(`${r.to}T23:59:59.999`).toISOString())}`
    : '';
  const flows = useQuery({
    queryKey: ['flows', campaignId, q],
    queryFn: () => api<{ items: Flow[] }>(`/campaigns/${campaignId}/flows${q}`).then((x) => x.items),
  });
  const items = flows.data ?? [];
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['flows', campaignId] });
    void qc.invalidateQueries({ queryKey: ['campaigns'] });
  };
  const call = async (p: Promise<unknown>, ok: string) => {
    try {
      await p;
      toast.success(ok);
      refresh();
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  const ids = [...selected];

  const reorder = (from: string, to: string) => {
    const a = items.find((f) => f.id === from);
    const b = items.find((f) => f.id === to);
    if (!a || !b || a.type !== b.type || from === to) return;
    const list = items.filter((f) => f.id !== from);
    list.splice(
      list.findIndex((f) => f.id === to),
      0,
      a,
    );
    list.sort((x, y) => TYPE_ORDER[x.type] - TYPE_ORDER[y.type]);
    qc.setQueryData(['flows', campaignId, q], list);
    void call(
      api(`/campaigns/${campaignId}/flows/order`, { method: 'PUT', body: { ids: list.map((f) => f.id) } }),
      'Order saved',
    );
  };

  return (
    <section className="flows-pane" aria-label="Flows">
      <div className="toolbar wrap">
        {editable && <AddFlowButton onAdd={(type) => setEditing({ flow: null, type })} />}
        {editable && rotation === 'weight' && (
          <Button
            onClick={() =>
              void call(
                api(`/campaigns/${campaignId}/flows/equalize`, { method: 'POST' }),
                'Weights equalized',
              )
            }
          >
            <Scale size={15} /> Equalize
          </Button>
        )}
        <button
          className="icon-btn"
          aria-label={collapsed ? 'Expand all' : 'Collapse all'}
          title={collapsed ? 'Expand all' : 'Collapse all'}
          onClick={() => setCollapsed(!collapsed)}
        >
          {collapsed ? <ChevronsUpDown size={17} /> : <ChevronsDownUp size={17} />}
        </button>
        <span className="grow" />
        <DateRangePicker value={range} tz={tz} onChange={setRange} />
        <button
          className="icon-btn"
          aria-label="Refresh flows"
          title="Refresh"
          onClick={() => void flows.refetch()}
        >
          <RefreshCw size={17} className={flows.isFetching ? 'spin' : ''} />
        </button>
      </div>

      {editable && selected.size > 0 && (
        <div className="bulk-bar">
          <span>{selected.size} selected</span>
          <Button
            onClick={() =>
              void call(api('/flows/bulk', { method: 'POST', body: { ids, action: 'clone' } }), 'Cloned')
            }
          >
            Clone
          </Button>
          <Button
            onClick={() =>
              void call(api('/flows/bulk', { method: 'POST', body: { ids, action: 'enable' } }), 'Enabled')
            }
          >
            Enable
          </Button>
          <Button
            onClick={() =>
              void call(api('/flows/bulk', { method: 'POST', body: { ids, action: 'disable' } }), 'Disabled')
            }
          >
            Disable
          </Button>
          <Button
            onClick={() => {
              const find = prompt('Find in redirect URLs:');
              if (!find) return;
              const replace = prompt(`Replace "${find}" with:`) ?? '';
              void call(
                api('/flows/bulk', { method: 'POST', body: { ids, action: 'replace_url', find, replace } }),
                'URLs updated',
              );
            }}
          >
            Replace in URL
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              if (confirm(`Delete ${selected.size} flow(s)?`))
                void call(
                  api('/flows/bulk', { method: 'POST', body: { ids, action: 'delete' } }),
                  'Deleted',
                ).then(() => setSelected(new Set()));
            }}
          >
            Delete
          </Button>
          <Button variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      <div className="flow-list-head">
        <Checkbox
          aria-label="Select all flows"
          checked={items.length > 0 && selected.size === items.length}
          indeterminate={selected.size > 0 && selected.size < items.length}
          onChange={(v) => setSelected(v ? new Set(items.map((f) => f.id)) : new Set())}
        />
        <span className="fl-id">ID</span>
        <span className="grow">Name</span>
        {rotation === 'weight' && <span className="fl-num">Weight</span>}
        <span className="fl-num">Clicks</span>
        <span className="fl-num">UC</span>
        <span className="fl-num">Bots</span>
        <span className="fl-del" />
      </div>

      {flows.isLoading && <div className="spinner" aria-label="Loading" />}
      {!flows.isLoading && items.length === 0 && (
        <div className="empty-flows">
          <p>No flows yet.</p>
          <p className="muted small">
            Add a <strong>forced</strong> flow for traffic that must be handled first (for example bots and
            banned IPs → 404), <strong>regular</strong> flows to route visitors by country, device or
            language, and a <strong>default</strong> flow for everyone else.
          </p>
        </div>
      )}

      {items.map((f) => (
        <article
          key={f.id}
          className={`flow-card type-${f.type} ${f.state === 'disabled' ? 'is-off' : ''} ${drag === f.id ? 'dragging' : ''}`}
          draggable={editable && f.type !== 'default'}
          onDragStart={() => setDrag(f.id)}
          onDragEnd={() => setDrag(null)}
          onDragOver={(e) => e.preventDefault()}
          onDrop={() => drag && reorder(drag, f.id)}
        >
          <div className="flow-card-head">
            {editable && f.type !== 'default' ? (
              <GripVertical size={15} className="drag-handle" aria-hidden />
            ) : (
              <span className="drag-space" />
            )}
            <Checkbox
              aria-label={`Select flow ${f.name}`}
              checked={selected.has(f.id)}
              onChange={(v) =>
                setSelected((s) => {
                  const n = new Set(s);
                  if (v) n.add(f.id);
                  else n.delete(f.id);
                  return n;
                })
              }
            />
            <span className="fl-id">
              {f.type === 'forced' ? (
                <Zap size={13} className="fl-forced" aria-label="Forced" />
              ) : f.type === 'default' ? (
                <span className="fl-default" aria-label="Default">
                  ▣
                </span>
              ) : (
                <span className={`fl-dot ${f.state}`} aria-label={f.state} />
              )}
              {f.id}
            </span>
            <button className="link grow fl-name" onClick={() => setEditing({ flow: f, type: f.type })}>
              {f.name}
            </button>
            {editable && (
              <button
                className="icon-btn tiny"
                aria-label={`Save ${f.name} as favourite`}
                title="Save as favourite"
                onClick={() =>
                  void call(api(`/flows/${f.id}/favourite`, { method: 'POST' }), 'Saved to favourites')
                }
              >
                <Star size={14} />
              </button>
            )}
            {rotation === 'weight' && (
              <span className="fl-num">
                {f.type === 'regular' ? <WeightInput flow={f} disabled={!editable} onSaved={refresh} /> : '—'}
              </span>
            )}
            <span className="fl-num">{f.stats?.clicks ?? 0}</span>
            <span className="fl-num">{f.stats?.uniq ?? 0}</span>
            <span className="fl-num">{f.stats?.bots ?? 0}</span>
            <span className="fl-del">
              {editable && (
                <button
                  className="icon-btn tiny"
                  aria-label={`Delete flow ${f.name}`}
                  onClick={() =>
                    confirm(`Delete flow "${f.name}"?`) &&
                    void call(api(`/flows/${f.id}`, { method: 'DELETE' }), 'Flow deleted')
                  }
                >
                  <Trash2 size={14} />
                </button>
              )}
            </span>
          </div>
          {!collapsed && <FlowSummary f={f} />}
        </article>
      ))}

      {editing && (
        <FlowEditor
          campaignId={campaignId}
          flow={editing.flow}
          newType={editing.type}
          readOnly={!editable}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function WeightInput({ flow, disabled, onSaved }: { flow: Flow; disabled: boolean; onSaved: () => void }) {
  const [v, setV] = useState(String(Number(flow.weight)));
  const save = async () => {
    if (Number(v) === Number(flow.weight)) return;
    try {
      await api(`/flows/${flow.id}`, { method: 'PATCH', body: { weight: Math.max(0, Number(v) || 0) } });
      onSaved();
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  return (
    <input
      className="input input-sm weight-input"
      type="number"
      min={0}
      aria-label={`Weight of ${flow.name}`}
      value={v}
      disabled={disabled}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function FlowSummary({ f }: { f: Flow }) {
  const lt = f.landings.reduce((s, l) => s + Number(l.share), 0) + Number(f.direct_share);
  const ot = f.offers.reduce((s, o) => s + Number(o.share), 0);
  const p = (v: string | number, t: number) => (t > 0 ? `${Math.round((Number(v) / t) * 100)}%` : '0%');
  return (
    <div className="flow-body">
      {f.filters.length > 0 && (
        <div className="flow-sec">
          <span className="flow-sec-title">Filters</span>
          <ul className="flow-filters">
            {f.filters.map((x, i) => (
              <li key={i} className={x.negate ? 'neg' : 'pos'}>
                {i > 0 && <span className="muted">{f.filter_mode} </span>}
                {filterSummary(x)}
              </li>
            ))}
          </ul>
        </div>
      )}
      {f.schema === 'landings_offers' && (
        <>
          <div className="flow-sec">
            <span className="flow-sec-title">Landing pages</span>
            {f.landings.length === 0 ? (
              <span className="muted small">Without landing</span>
            ) : (
              <ul>
                {f.landings.map((l) => (
                  <li key={l.landing_id} className={l.state === 'disabled' ? 'is-off' : ''}>
                    <span className="muted">[{l.landing_id}]</span> {l.name}{' '}
                    <span className="muted">{p(l.share, lt)}</span>
                  </li>
                ))}
                {Number(f.direct_share) > 0 && (
                  <li>
                    Without landing <span className="muted">{p(f.direct_share, lt)}</span>
                  </li>
                )}
              </ul>
            )}
          </div>
          <div className="flow-sec">
            <span className="flow-sec-title">
              Offers{f.offer_select === 'before_click' ? ' (picked before click)' : ''}
            </span>
            {f.offers.length === 0 ? (
              <span className="field-error small">No offers</span>
            ) : (
              <ul>
                {f.offers.map((o) => (
                  <li key={o.offer_id} className={o.state === 'disabled' ? 'is-off' : ''}>
                    <span className="muted">[{o.offer_id}]</span> {o.name}{' '}
                    <span className="muted">{p(o.share, ot)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {f.schema === 'redirect' && (
        <div className="flow-sec">
          <span className="flow-sec-title">Redirect ({REDIRECT_LABEL[f.redirect_type ?? 'http302']})</span>
          <span className="mono small break">{f.redirect_url}</span>
        </div>
      )}
      {f.schema === 'action' && (
        <div className="flow-sec">
          <span className="flow-sec-title">Action</span>
          <span>
            {ACTION_LABEL[f.action ?? ''] ?? f.action}
            {f.action === 'send_to_campaign' && f.action_payload ? ` #${f.action_payload}` : ''}
          </span>
        </div>
      )}
      {!f.collect_clicks && <div className="muted small">Clicks are not collected for this flow.</div>}
    </div>
  );
}
