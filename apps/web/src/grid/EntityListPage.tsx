import * as Menu from '@radix-ui/react-dropdown-menu';
import {
  CircleHelp,
  Copy,
  Eye,
  MoreVertical,
  Pencil,
  Power,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api/client';
import {
  errorText,
  useEntityAction,
  useGrid,
  useGroups,
  useMetrics,
  useOptions,
  type EntityPath,
  type GridRequest,
  type GridResponse,
  type GridRow,
  type GroupKind,
} from '../api/entities';
import type { Me, Section } from '../api/types';
import { useCurrentUser } from '../app/AppRoutes';
import { DateRangePicker } from '../components/DateRangePicker';
import { Button, PageHeader } from '../components/ui';
import { resolveRange } from '../lib/dates';
import { toast } from '../lib/toast';
import { ColumnsSelector } from './ColumnsSelector';
import { DataGrid } from './DataGrid';
import { download, formatMetric, toCsv } from './format';
import { GroupsModal } from './GroupsModal';
import type { AttrDef, ColumnDef } from './types';
import { useGridState, type GridState } from './useGridState';

export interface EditorProps {
  id: string | null;
  onClose: () => void;
}

export interface ListConfig {
  entity: EntityPath;
  /** grid_views page key */
  page: string;
  title: string;
  singular: string;
  section: Section;
  groupKind?: GroupKind;
  attributes: AttrDef[];
  defaultColumns: string[];
  filters: ('group' | 'network' | 'source' | 'state')[];
  /** Modal editor; full-page editors use `open` instead. */
  Editor?: ComponentType<EditorProps>;
  open?: (id: string | null) => void;
  /** Extra icons after the name (copy link, report, ...). */
  rowIcons?: (r: GridRow) => ReactNode;
  defaultPerPage?: number;
  preview?: boolean;
  help: string;
}

export function canCreate(me: Me, section: Section): boolean {
  if (me.user.role === 'admin') return true;
  const l = me.permissions.find((p) => p.section === section)?.level;
  return l === 'full' || l === 'created_and_selected';
}
export function canEdit(me: Me, section: Section): boolean {
  if (me.user.role === 'admin') return true;
  const l = me.permissions.find((p) => p.section === section)?.level;
  return !!l && l !== 'none' && l !== 'read_only';
}

const PROFITABILITY: ColumnDef = { key: 'profitability', label: 'Profitability', kind: 'stripe' };

/** Generic catalogue list page: toolbar, filters, grid, columns, groups, bulk actions. */
export function EntityListPage({ cfg }: { cfg: ListConfig }) {
  const me = useCurrentUser();
  const tz = me.user.timezone;
  const metrics = useMetrics();
  const defaults = useMemo<GridState>(
    () => ({
      columns: cfg.defaultColumns,
      widths: {},
      sort: null,
      filters: {},
      search: '',
      range: { preset: 'today' },
      page: 1,
      per_page: cfg.defaultPerPage ?? 50,
    }),
    [cfg.defaultColumns, cfg.defaultPerPage],
  );
  const { state, set, reset, ready } = useGridState(cfg.page, defaults);
  const [search, setSearch] = useState(state.search);
  // Global search opens an item with navigate(page, { state: { edit: id } }).
  const location = useLocation();
  const [editing, setEditingState] = useState<string | 'new' | null>(
    () => (location.state as { edit?: string } | null)?.edit ?? null,
  );
  const navigateTo = useNavigate();
  useEffect(() => {
    const id = (location.state as { edit?: string } | null)?.edit;
    if (!id) return;
    setEditingState(id);
    // Drop it from history so a reload does not open the editor again.
    navigateTo(`${location.pathname}${location.search}`, { replace: true, state: null });
  }, [location.state, location.pathname, location.search, navigateTo]);
  const setEditing = (v: string | 'new' | null) => {
    if (v !== null && cfg.open) cfg.open(v === 'new' ? null : v);
    else setEditingState(v);
  };
  const [colsOpen, setColsOpen] = useState(false);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const groups = useGroups(cfg.groupKind);
  const networks = useOptions('affiliate-networks', '', cfg.filters.includes('network'));
  const sources = useOptions('traffic-sources', '', cfg.filters.includes('source'));
  const action = useEntityAction(cfg.entity);
  const editable = canEdit(me, cfg.section);

  // Debounced search box → URL state.
  useEffect(() => {
    if (search === state.search) return;
    const t = setTimeout(() => set({ search, page: 1 }), 300);
    return () => clearTimeout(t);
  }, [search, state.search, set]);

  const allColumns = useMemo<ColumnDef[]>(() => {
    const attrs: ColumnDef[] = cfg.attributes.map((a) => ({ ...a, kind: 'attr' }));
    const ms: ColumnDef[] = (metrics.data ?? []).map((m) => ({
      key: m.key,
      label: m.label,
      kind: 'metric',
      metric: m,
      custom: m.kind === 'custom' || (m.key.startsWith('conv_') && !BUILTIN_CONV.has(m.key)),
      align: 'right',
      width: 110,
    }));
    return [PROFITABILITY, ...attrs, ...ms];
  }, [cfg.attributes, metrics.data]);
  const byKey = useMemo(() => new Map(allColumns.map((c) => [c.key, c])), [allColumns]);

  // Drop columns the user cannot see (hidden metrics, removed custom metrics).
  const chosen = state.columns.filter((k) => byKey.has(k));
  const visibleCols = chosen.filter((k) => k !== 'profitability').map((k) => byKey.get(k)!);

  const range = resolveRange(state.range, tz);
  const req: GridRequest = {
    columns: chosen,
    filters: { ...state.filters, search: state.search || undefined },
    sort: state.sort ? [state.sort] : [],
    page: state.page,
    per_page: state.per_page,
    ...(range ? { range: { ...range, tz } } : {}),
  };
  const grid = useGrid(cfg.entity, req, ready && metrics.isSuccess);

  useEffect(() => {
    if (grid.error) toast.error(errorText(grid.error, 'Could not load the list'));
  }, [grid.error]);

  const setFilter = (k: string, v: string) => {
    const f = { ...state.filters };
    if (v) f[k] = v;
    else delete f[k];
    set({ filters: f, page: 1 });
  };

  const run = (a: Parameters<typeof action.mutate>[0], ok: string, after?: () => void) =>
    action.mutate(a, {
      onSuccess: () => {
        toast.success(ok);
        after?.();
      },
      onError: (e) => toast.error(errorText(e)),
    });

  const exportCsv = async () => {
    try {
      const all = await api<GridResponse>(`/${cfg.entity}/grid`, {
        method: 'POST',
        body: { ...req, page: 1, per_page: 1000 },
      });
      const cols = visibleCols;
      const header = ['ID', 'Name', 'State', ...cols.map((c) => c.label)];
      const rows = all.rows.map((r: GridRow) => [
        r.id,
        r.name,
        r.state,
        ...cols.map((c) => (c.csv ? c.csv(r[c.key], r) : c.metric ? r[c.key] : r[c.key])),
      ]);
      rows.push([
        '',
        'Total',
        '',
        ...cols.map((c) => (c.metric ? formatMetric(all.totals[c.key], c.metric).replace(/[$,%]/g, '') : '')),
      ]);
      download(`${cfg.page}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(header, rows));
      if (all.total > 1000) toast.success('Exported the first 1,000 rows');
    } catch (e) {
      toast.error(errorText(e, 'Export failed'));
    }
  };

  const ids = [...selected];

  return (
    <>
      <PageHeader title={cfg.title} />
      <div className="toolbar wrap">
        {canCreate(me, cfg.section) && (
          <Button variant="primary" onClick={() => setEditing('new')}>
            Create
          </Button>
        )}
        {cfg.groupKind && <Button onClick={() => setGroupsOpen(true)}>Groups</Button>}
        <div className="search-input">
          <Search size={15} />
          <input
            className="input"
            placeholder="Search..."
            aria-label="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <a className="help-link" href={cfg.help} target="_blank" rel="noreferrer">
          <CircleHelp size={15} /> How to work with {cfg.title.toLowerCase()}?
        </a>
        <span className="grow" />
        {cfg.filters.includes('group') && (
          <select
            className="input"
            aria-label="Group filter"
            value={state.filters.group_id ?? ''}
            onChange={(e) => setFilter('group_id', e.target.value)}
          >
            <option value="">All groups</option>
            {groups.data?.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </select>
        )}
        {cfg.filters.includes('network') && (
          <select
            className="input"
            aria-label="Affiliate network filter"
            value={state.filters.affiliate_network_id ?? ''}
            onChange={(e) => setFilter('affiliate_network_id', e.target.value)}
          >
            <option value="">All affiliate networks</option>
            {networks.data?.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        )}
        {cfg.filters.includes('source') && (
          <select
            className="input"
            aria-label="Traffic source filter"
            value={state.filters.source_id ?? ''}
            onChange={(e) => setFilter('source_id', e.target.value)}
          >
            <option value="">All sources</option>
            {sources.data?.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </select>
        )}
        {cfg.filters.includes('state') && (
          <select
            className="input"
            aria-label="State filter"
            value={state.filters.state ?? ''}
            onChange={(e) => setFilter('state', e.target.value)}
          >
            <option value="">All states</option>
            <option value="active">Active</option>
            <option value="disabled">Disabled</option>
          </select>
        )}
        <DateRangePicker value={state.range} tz={tz} onChange={(r) => set({ range: r, page: 1 })} />
        <button className="icon-btn" aria-label="Refresh" title="Refresh" onClick={() => void grid.refetch()}>
          <RefreshCw size={17} className={grid.isFetching ? 'spin' : ''} />
        </button>
        <button className="icon-btn" aria-label="Columns" title="Columns" onClick={() => setColsOpen(true)}>
          <Settings2 size={18} />
        </button>
      </div>

      {editable && selected.size > 0 && (
        <div className="bulk-bar">
          <span>{selected.size} selected</span>
          <Button onClick={() => run({ kind: 'bulk', ids, action: 'enable' }, 'Enabled')}>Enable</Button>
          <Button onClick={() => run({ kind: 'bulk', ids, action: 'disable' }, 'Disabled')}>Disable</Button>
          {cfg.groupKind && (
            <select
              className="input"
              aria-label="Move to group"
              value=""
              onChange={(e) =>
                run(
                  {
                    kind: 'bulk',
                    ids,
                    action: 'move_group',
                    group_id: e.target.value === 'none' ? null : e.target.value,
                  },
                  'Moved',
                )
              }
            >
              <option value="" disabled>
                Move to group…
              </option>
              <option value="none">No group</option>
              {groups.data?.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
          <Button
            variant="danger"
            onClick={() => {
              if (confirm(`Move ${selected.size} item(s) to the archive?`))
                run({ kind: 'bulk', ids, action: 'delete' }, 'Moved to archive', () =>
                  setSelected(new Set()),
                );
            }}
          >
            Delete
          </Button>
          <Button variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}

      <DataGrid
        rows={grid.data?.rows ?? []}
        totals={grid.data?.totals ?? {}}
        total={grid.data?.total ?? 0}
        loading={!grid.data && (grid.isLoading || metrics.isLoading || !ready)}
        fetching={grid.isFetching}
        columns={visibleCols}
        stripe={chosen.includes('profitability')}
        sort={state.sort}
        onSort={(column) =>
          set({
            sort:
              state.sort?.column !== column
                ? { column, dir: 'desc' }
                : state.sort.dir === 'desc'
                  ? { column, dir: 'asc' }
                  : null,
          })
        }
        widths={state.widths}
        onResize={(k, w) => {
          const widths = { ...state.widths };
          if (w > 0) widths[k] = w;
          else delete widths[k];
          set({ widths });
        }}
        onReorder={(from, to) => {
          const n = chosen.filter((k) => k !== from);
          n.splice(n.indexOf(to), 0, from);
          set({ columns: n });
        }}
        selectable={editable}
        selected={selected}
        onSelect={setSelected}
        nameCell={(r) => (
          <span className="name-cell">
            <button className="link" onClick={() => setEditing(r.id)}>
              {r.name}
            </button>
            {cfg.rowIcons?.(r)}
            {cfg.preview && (
              <button
                className="icon-btn tiny"
                aria-label={`Preview ${r.name}`}
                title="Preview"
                onClick={async () => {
                  try {
                    const { url } = await api<{ url: string | null }>(`/${cfg.entity}/${r.id}/preview-url`);
                    if (url) window.open(url, '_blank', 'noopener');
                    else toast.error('Nothing to preview yet');
                  } catch (e) {
                    toast.error(errorText(e));
                  }
                }}
              >
                <Eye size={14} />
              </button>
            )}
          </span>
        )}
        rowMenu={(r) => (
          <Menu.Root>
            <Menu.Trigger asChild>
              <button className="icon-btn tiny" aria-label={`Actions for ${r.name}`}>
                <MoreVertical size={15} />
              </button>
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content className="menu" align="start" sideOffset={4}>
                <Menu.Item className="menu-item" onSelect={() => setEditing(r.id)}>
                  <Pencil size={15} /> {editable ? 'Edit' : 'View'}
                </Menu.Item>
                {canCreate(me, cfg.section) && (
                  <Menu.Item
                    className="menu-item"
                    onSelect={() => run({ kind: 'clone', id: r.id }, 'Cloned')}
                  >
                    <Copy size={15} /> Clone
                  </Menu.Item>
                )}
                {editable && (
                  <>
                    <Menu.Item
                      className="menu-item"
                      onSelect={() =>
                        run(
                          { kind: 'bulk', ids: [r.id], action: r.state === 'active' ? 'disable' : 'enable' },
                          r.state === 'active' ? 'Disabled' : 'Enabled',
                        )
                      }
                    >
                      <Power size={15} /> {r.state === 'active' ? 'Disable' : 'Enable'}
                    </Menu.Item>
                    <Menu.Separator className="menu-sep" />
                    <Menu.Item
                      className="menu-item danger"
                      onSelect={() => {
                        if (confirm(`Move "${r.name}" to the archive?`))
                          run({ kind: 'delete', id: r.id }, 'Moved to archive');
                      }}
                    >
                      <Trash2 size={15} /> Delete
                    </Menu.Item>
                  </>
                )}
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
        )}
        page={state.page}
        perPage={state.per_page}
        onPage={(page) => set({ page })}
        onPerPage={(per_page) => set({ per_page, page: 1 })}
        onExport={() => void exportCsv()}
        empty={
          state.search || Object.keys(state.filters).length ? (
            <>Nothing matches these filters.</>
          ) : (
            <>No {cfg.title.toLowerCase()} yet.</>
          )
        }
      />

      {colsOpen && (
        <ColumnsSelector
          all={allColumns}
          selected={chosen}
          defaults={cfg.defaultColumns.filter((k) => byKey.has(k))}
          onClose={() => setColsOpen(false)}
          onApply={(cols) => {
            setColsOpen(false);
            if (JSON.stringify(cols) === JSON.stringify(cfg.defaultColumns)) reset();
            else
              set({
                columns: cols,
                sort: state.sort && cols.includes(state.sort.column) ? state.sort : null,
              });
          }}
        />
      )}
      {groupsOpen && cfg.groupKind && (
        <GroupsModal
          kind={cfg.groupKind}
          canManage={canCreate(me, cfg.section)}
          onClose={() => setGroupsOpen(false)}
          onFilter={(gid) => setFilter('group_id', gid)}
        />
      )}
      {editing && cfg.Editor && (
        <cfg.Editor id={editing === 'new' ? null : editing} onClose={() => setEditingState(null)} />
      )}
    </>
  );
}

const BUILTIN_CONV = new Set([
  'conv_sale',
  'conv_lead',
  'conv_rejected',
  'conv_registration',
  'conv_deposit',
  'conv_trash',
  'conv_upsell',
]);
