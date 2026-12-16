# 10. Frontend (React admin)

Screen-by-screen content is in [`../AFT-UI-spec.md`](../AFT-UI-spec.md) (sections 1–4). This file covers how to build it.

## 1. Stack
React 18 + TypeScript + Vite, React Router 6 (base `/admin`), TanStack Query (server state), TanStack Table + @tanstack/react-virtual (grids), Zustand (UI state: sidebar, toasts), react-hook-form + zod (forms, schemas shared from `packages/shared`), dnd-kit (flow and column reorder), Recharts (charts), Radix UI primitives (dialog, dropdown, popover, tabs, tooltip) styled with Tailwind, date-fns + date-fns-tz, i18next.

## 2. Folder layout
```
apps/web/src/
├─ app/            router, providers, layout (TopBar, Sidebar), auth guard
├─ api/            typed fetch client generated from OpenAPI + query hooks per entity
├─ components/     design-system: Button, Input, Select, Combobox, Modal, Tabs, Toggle, Radio, DateRangePicker,
│                  DataGrid, ColumnsSelector, GroupsModal, ParametersTable, MacroPicker, StatsChart, KpiTile,
│                  Toast, CopyField, CodeBlock, StatusDot, EmptyState, ConfirmDialog
├─ features/
│  ├─ dashboard/  campaigns/  campaign-editor/  flows/  landings/  offers/  networks/  sources/
│  ├─ reports/ (builder, tree, clicks-log, conversions-log, exports, bw-lists)
│  ├─ trends/  domains/  users/  settings/*  maintenance/*  integrations/*  setup/  login/
├─ lib/            url-state (encode grid state in ?s=), format (money, percent), metrics client, permissions
└─ styles/         tokens.css, tailwind.css
```

## 3. Design tokens (dark theme, from screenshots)
```css
:root {
  --bg: #1e1e1e;  --panel: #262626;  --panel-2: #2d2d2d;  --border: #333;  --border-strong: #444;
  --text: #e6e6e6;  --text-muted: #9a9a9a;  --text-dim: #6b6b6b;
  --primary: #4cc15a;  --primary-hover: #43ad50;  --primary-text: #0f1a10;
  --link: #3b9cff;  --danger: #e5484d;  --warning: #f5a524;  --success: #4cc15a;
  --positive: #4cc15a;  --negative: #e5484d;
  --tile-clicks: #2f6fde; --tile-uc: #7c4ddb; --tile-conv: #c2185b; --tile-cost: #8a8f2a;
  --tile-revenue: #e07b25; --tile-profit: #1f9e8f; --tile-roi: #1aa6c8;
  --radius: 4px;  --font: 'Inter', system-ui, sans-serif;  --fs-table: 13px;  --row-h: 32px;
}
```
Logo: text mark "AFT" in the top-left. Keep layout and density close to the screenshots, but with AFT's own logo, icons (lucide-react) and copy.

## 4. Key shared components

### DataGrid
- Props: `entity`, `defaultColumns`, `attributeColumns`, `filters` (toolbar config), `rowActions`, `onRowClick`.
- Fetches via `POST /:entity/grid`; state (columns, widths, order, sort, filters, range, page, size) lives in the URL `?s=<base64url json>` and is persisted to `grid_views` per user on change (debounced).
- Virtualised rows, sticky header and totals row, column resize/reorder (dnd-kit), profitability stripe (`box-shadow: inset 3px 0 var(--positive|--negative)`), selection checkboxes + bulk action bar, footer pager + page size + Export.
- Cell renderers by metric format; sign colouring for profit/ROI.

### ColumnsSelector
Searchable, draggable checklist from `GET /reports/metrics` + attribute columns; Select all, Restore default, Apply.

### Combobox ("type to search or create")
Async options from `/:entity/options?search=`; "Create 'X'" item calls the create endpoint inline.

### Modal
Header with title + Documentation link + close; scroll body; footer with optional "Add more" checkbox, Cancel, primary action. Unsaved-changes guard.

### ParametersTable
Fixed rows + Sub Id 1..30, with editable label for sub ids; used by Source modal and Campaign → Parameters tab.

### MacroPicker
Pencil icon next to URL inputs; popover lists macros grouped (UI spec §8.6) with search; inserts at cursor.

### StatsChart
Recharts `ComposedChart`, left axis for counts/percent, right axis for money, clickable legend toggles series.

### TopBar
Hamburger (collapse), AFT logo (from branding), global Search (debounced `GET /search`, grouped results, Enter on an exact subid opens Clicks log), Help (?) menu with the current page's docs link and API reference, Notifications bell (unread badge, polls every 60 s), profile menu (Profile, API keys, Language, Time zone, Log out).

### Branding (Settings → Branding)
App name, logo upload (SVG/PNG ≤ 200 KB), primary colour (overrides `--primary`), favicon. Applied to the admin shell and login page. Lets resellers or agencies white-label their own install.

## 5. Campaign editor (most complex screen)
- Route `/campaigns/:id/:tab`; left pane tabs (General, Tracking, Integrations, Parameters, S2S postbacks, Notes), right pane Flows.
- Local draft state in a Zustand store per campaign; Save sends campaign + flows diff in one `PATCH /campaigns/:id` with `flows` array (server applies in a transaction and bumps `config_version`). Optional autosave (setting) debounced 3 s.
- Flow list: dnd-kit sortable within type sections (forced → regular → default), weight inputs in weight mode, Equalize, bulk select actions, inline stats from `/campaigns/:id/flows?range`.
- Flow editor modal: tabs Main | Schema | Filters. Filters tab: "Add filter" menu grouped (Geo, Device, Traffic, Visitor, Time, Limits), each filter a row with IS/IS NOT toggle, type-specific value editor (country multi-select with geo-profile picker, tag input with mask hint, version comparator, timetable grid), remove. AND/OR toggle.
- Filter summary text in flow cards generated by `packages/shared/filters/describe.ts` (same function used in the traffic log).
- Log drawer: campaign change history + live traffic log (polls every 3 s while open).

## 6. Screen build order (matches roadmap)
1. Shell: login, setup, layout, sidebar, top bar, toasts, profile.
2. Design-system components + DataGrid + ColumnsSelector + Groups modal.
3. Traffic sources, Affiliate networks, Offers, Landings (list + modals).
4. Campaigns list + Campaign editor + Flow editor.
5. Domains.
6. Dashboard, Trends, Clicks log, Conversions log.
7. Report builder, saved reports, exports, BW lists.
8. Settings pages, Users + permissions.
9. Maintenance pages, Integrations.

## 7. Quality bar
- Keyboard: modals trap focus, Esc closes, Enter submits.
- Every list page: loading skeleton, empty state with "Create" CTA, error state with retry.
- Numbers right-aligned, tabular-nums.
- Works at 1280 px wide; sidebar collapses below 1440 px. Mobile is read-only best effort (dashboard + lists).
