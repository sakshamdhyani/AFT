import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Entity } from '../../api/entities';
import { useCurrentUser } from '../../app/AppRoutes';
import { CodeTabs, Textarea } from '../../components/controls';
import { Field, Input } from '../../components/ui';
import {
  canCreate,
  canEdit,
  EntityListPage,
  type EditorProps,
  type ListConfig,
} from '../../grid/EntityListPage';
import { toast } from '../../lib/toast';
import {
  DOCS,
  EditorModal,
  GroupPicker,
  PageFields,
  emptyPage,
  pageFromEntity,
  pageToBody,
  useEntityForm,
  ZipUpload,
  type PageForm,
} from './common';
import { uploadAfterSave, useFiles } from './Offers';
import { dateAttrs, notesAttr } from './TrafficSources';

interface Form extends PageForm {
  name: string;
  group_id: string | null;
  notes: string;
  folder: string | null;
}
const empty: Form = { ...emptyPage, name: '', group_id: null, notes: '', folder: null };
const fromEntity = (e: Entity): Form => ({
  ...pageFromEntity(e),
  name: e.name,
  group_id: (e.group_id as string) ?? null,
  notes: e.notes ?? '',
  folder: (e.folder as string) ?? null,
});

/** Static snippet text for a new landing (the server adds the tracker host once it exists). */
const DEFAULT_SNIPPETS = {
  html: '<a href="{offer}">Go to offer</a>',
  js: '<script>\n  // Available after the landing is saved.\n</script>',
  php: '<?php /* Available after the landing is saved. */ ?>',
};

function LandingEditor({ id, onClose }: EditorProps) {
  const me = useCurrentUser();
  const qc = useQueryClient();
  const f = useEntityForm('landings', id, empty, fromEntity);
  const [addMore, setAddMore] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const files = useFiles('landings', id, f.form.type === 'local' && !!f.form.folder);
  const snippets = useQuery({
    queryKey: ['landings', 'snippets', id],
    queryFn: () => api<typeof DEFAULT_SNIPPETS>(`/landings/${id}/snippets`),
    enabled: !!id,
    staleTime: Infinity,
  });
  const readOnly = !!id && !canEdit(me, 'landings');
  const { form, set, errors } = f;
  const sn = snippets.data ?? DEFAULT_SNIPPETS;

  const save = async () => {
    const saved = await f.submit({
      name: form.name,
      group_id: form.group_id,
      ...pageToBody(form),
      notes: form.notes || null,
    });
    if (!saved) return;
    if (!(await uploadAfterSave('landings', saved, file, qc))) return;
    toast.success(id ? 'Landing page saved' : 'Landing page created');
    if (addMore && !id) {
      f.setForm(empty);
      setFile(null);
    } else onClose();
  };

  return (
    <EditorModal
      title={id ? `Edit landing page: ${form.name}` : 'Create landing page'}
      isNew={!id}
      ready={f.ready}
      saving={f.saving}
      readOnly={readOnly}
      addMore={addMore}
      onAddMore={setAddMore}
      onSave={() => void save()}
      onClose={onClose}
      width={720}
    >
      <div className="form-grid">
        <Field label="Name" error={errors.name}>
          <Input value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus />
        </Field>
        <Field label="Group" error={errors.group_id}>
          <GroupPicker
            kind="landing"
            value={form.group_id}
            onChange={(v) => set('group_id', v)}
            canCreate={canCreate(me, 'landings')}
          />
        </Field>
      </div>
      <PageFields
        form={form}
        set={(k, v) => set(k, v as never)}
        errors={errors}
        urlLabel="URL"
        local={
          <>
            <ZipUpload
              file={file}
              onFile={setFile}
              folder={form.folder}
              folderPrefix="/lander"
              fileCount={files.data?.length}
            />
            {files.data && files.data.length > 0 && (
              <details className="file-tree">
                <summary>Files ({files.data.length})</summary>
                <ul>
                  {files.data.slice(0, 300).map((x) => (
                    <li key={x.path}>
                      <code>{x.path}</code> <span className="muted">{(x.size / 1024).toFixed(1)} KB</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        }
      />
      {form.type !== 'action' && (
        <div className="offer-link">
          <h3>Offer link</h3>
          <p className="muted small">
            Put this link in the landing so a visitor&apos;s click goes on to the offer of the flow.{' '}
            <code>{'{offer}'}</code> is replaced in local landings; landings hosted elsewhere use the JS or
            PHP version.
          </p>
          <CodeTabs
            snippets={[
              { key: 'html', label: 'HTML', code: sn.html },
              { key: 'js', label: 'JS', code: sn.js },
              { key: 'php', label: 'PHP', code: sn.php },
            ]}
          />
        </div>
      )}
      <Field label="Notes">
        <Textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
    </EditorModal>
  );
}

const config: ListConfig = {
  entity: 'landings',
  page: 'landings',
  title: 'Landing Pages',
  singular: 'landing page',
  section: 'landings',
  groupKind: 'landing',
  attributes: [
    { key: 'group', label: 'Group', width: 140 },
    notesAttr,
    { key: 'type', label: 'Type' },
    { key: 'url', label: 'URL', width: 220 },
    { key: 'folder', label: 'Folder' },
    { key: 'group_id', label: 'Group ID' },
    ...dateAttrs,
  ],
  defaultColumns: [
    'profitability',
    'group',
    'clicks',
    'lp_clicks',
    'lp_ctr',
    'conversions',
    'cr',
    'epc_confirmed',
    'cpc',
    'revenue_confirmed',
    'cost',
    'profit_confirmed',
    'roi_confirmed',
  ],
  filters: ['group', 'state'],
  Editor: LandingEditor,
  preview: true,
  help: `${DOCS}#landings-pages`,
};

export function LandingsPage() {
  return <EntityListPage cfg={config} />;
}
