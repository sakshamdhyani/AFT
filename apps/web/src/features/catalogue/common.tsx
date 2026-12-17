import { ExternalLink, Upload } from 'lucide-react';
import { docsUrl } from '../../lib/docs';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../api/client';
import {
  errorText,
  fieldErrors,
  useEntity,
  useGroups,
  useGroupMutations,
  useOptions,
  useSaveEntity,
  type Entity,
  type EntityPath,
  type GroupKind,
  type Option,
  type PageType,
} from '../../api/entities';
import { useQueryClient } from '@tanstack/react-query';
import { Combobox } from '../../components/Combobox';
import { Modal } from '../../components/Modal';
import { Checkbox, Segmented, Textarea } from '../../components/controls';
import { Button, Field, Input, Select, Spinner } from '../../components/ui';
import { toast } from '../../lib/toast';

/** Catalogue help: the user guide page with one anchor per entity. */
export const DOCS = docsUrl('catalogue.md');

/** Loads an entity into a form, saves it, and handles "Add more". */
export function useEntityForm<F extends object>(
  entity: EntityPath,
  id: string | null,
  empty: F,
  fromEntity: (e: Entity) => F,
) {
  const loaded = useEntity(entity, id);
  const [form, setForm] = useState<F>(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const save = useSaveEntity(entity);
  const ready = !id || loaded.isSuccess;

  useEffect(() => {
    if (loaded.data) setForm(fromEntity(loaded.data));
    // fromEntity is stable per editor
  }, [loaded.data]);

  const set = <K extends keyof F>(k: K, v: F[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => {
      if (!e[k as string]) return e;
      const n = { ...e };
      delete n[k as string];
      return n;
    });
  };

  const submit = async (body: Record<string, unknown>): Promise<Entity | null> => {
    setErrors({});
    try {
      return await save.mutateAsync({ id: id ?? undefined, body });
    } catch (e) {
      const fe = fieldErrors(e);
      setErrors(fe);
      toast.error(errorText(e, 'Could not save'));
      return null;
    }
  };

  return {
    form,
    set,
    setForm,
    errors,
    setErrors,
    ready,
    loadError: loaded.error,
    submit,
    saving: save.isPending,
    entity: loaded.data,
  };
}

/** Create/Edit modal frame (docs/AFT-UI-spec.md §2.5). */
export function EditorModal({
  title,
  isNew,
  ready,
  saving,
  readOnly,
  addMore,
  onAddMore,
  onSave,
  onClose,
  width = 680,
  children,
}: {
  title: string;
  isNew: boolean;
  ready: boolean;
  saving: boolean;
  readOnly?: boolean;
  addMore: boolean;
  onAddMore: (v: boolean) => void;
  onSave: () => void;
  onClose: () => void;
  width?: number;
  children: ReactNode;
}) {
  return (
    <Modal
      open
      onClose={onClose}
      title={title}
      width={width}
      footer={
        <>
          <a className="help-link footer-left" href={DOCS} target="_blank" rel="noreferrer">
            Documentation <ExternalLink size={13} />
          </a>
          {isNew && !readOnly && (
            <Checkbox checked={addMore} onChange={onAddMore}>
              Add more
            </Checkbox>
          )}
          <Button onClick={onClose}>{readOnly ? 'Close' : 'Cancel'}</Button>
          {!readOnly && (
            <Button variant="primary" onClick={onSave} disabled={saving || !ready}>
              {saving ? 'Saving…' : isNew ? 'Create' : 'Save'}
            </Button>
          )}
        </>
      }
    >
      {ready ? (
        <form
          className={readOnly ? 'readonly-form' : ''}
          onSubmit={(e) => {
            e.preventDefault();
            onSave();
          }}
        >
          <fieldset disabled={readOnly} className="plain-fieldset">
            {children}
          </fieldset>
          <button type="submit" hidden />
        </form>
      ) : (
        <Spinner />
      )}
    </Modal>
  );
}

export function GroupPicker({
  kind,
  value,
  onChange,
  canCreate,
}: {
  kind: GroupKind;
  value: string | null;
  onChange: (id: string | null) => void;
  canCreate: boolean;
}) {
  const groups = useGroups(kind);
  const { create } = useGroupMutations(kind);
  return (
    <Combobox
      ariaLabel="Group"
      value={value}
      options={(groups.data ?? []).map((g) => ({ id: g.id, name: g.name }))}
      onChange={(id) => onChange(id)}
      onCreate={
        canCreate
          ? async (name) => {
              const g = await create.mutateAsync(name).catch((e: unknown) => {
                toast.error(errorText(e));
                throw e;
              });
              return { id: g.id, name: g.name };
            }
          : undefined
      }
    />
  );
}

/** Combobox over another entity's /options, optionally creating by name. */
export function EntityPicker({
  entity,
  value,
  onChange,
  createBody,
  ariaLabel,
  exclude,
}: {
  entity: EntityPath;
  value: string | null;
  onChange: (id: string | null) => void;
  /** Body for "Create '<name>'"; omit to disable creating. */
  createBody?: (name: string) => Record<string, unknown>;
  ariaLabel: string;
  exclude?: string | null;
}) {
  const [q, setQ] = useState('');
  const opts = useOptions(entity, q);
  const qc = useQueryClient();
  const current = useEntity(entity, value && !opts.data?.some((o) => o.id === value) ? value : null);
  const options: Option[] = (opts.data ?? []).filter((o) => o.id !== exclude);
  return (
    <Combobox
      ariaLabel={ariaLabel}
      value={value}
      valueLabel={current.data?.name}
      options={options}
      onSearch={setQ}
      onChange={(id) => onChange(id)}
      onCreate={
        createBody
          ? async (name) => {
              try {
                const e = await api<Entity>(`/${entity}`, { method: 'POST', body: createBody(name) });
                void qc.invalidateQueries({ queryKey: [entity] });
                return { id: e.id, name: e.name };
              } catch (err) {
                toast.error(errorText(err));
                throw err;
              }
            }
          : undefined
      }
    />
  );
}

export const PAGE_TYPES: { value: PageType; label: string }[] = [
  { value: 'local', label: 'Local' },
  { value: 'redirect', label: 'Redirect' },
  { value: 'preload', label: 'Preload' },
  { value: 'action', label: 'Action' },
];

export const REDIRECT_TYPES = [
  ['http302', 'HTTP redirect (302)'],
  ['meta', 'Meta refresh'],
  ['double_meta', 'Double meta refresh'],
  ['js', 'JavaScript'],
  ['blank_referrer', 'Blank referrer'],
  ['form_submit', 'Form submit'],
  ['iframe', 'iframe'],
  ['curl', 'CURL (load page content)'],
  ['remote', 'Remote (ask URL for a target)'],
] as const;

export const ACTIONS = [
  ['not_found', '404 Not Found'],
  ['show_text', 'Show text'],
  ['show_html', 'Show HTML'],
  ['do_nothing', 'Do nothing'],
  ['send_to_campaign', 'Send to campaign'],
] as const;

export interface PageForm {
  type: PageType;
  url: string;
  redirect_type: string;
  action: string;
  action_payload: string;
}

export const emptyPage: PageForm = {
  type: 'redirect',
  url: '',
  redirect_type: 'http302',
  action: 'not_found',
  action_payload: '',
};

export const pageFromEntity = (e: Entity): PageForm => ({
  type: (e.type as PageType) ?? 'redirect',
  url: (e.url as string) ?? '',
  redirect_type: (e.redirect_type as string) ?? 'http302',
  action: (e.action as string) ?? 'not_found',
  action_payload: (e.action_payload as string) ?? '',
});

export const pageToBody = (f: PageForm) => ({
  type: f.type,
  url: f.type === 'redirect' || f.type === 'preload' ? f.url.trim() || null : null,
  redirect_type: f.type === 'redirect' ? f.redirect_type : null,
  action: f.type === 'action' ? f.action : null,
  action_payload:
    f.type === 'action' && ['show_text', 'show_html', 'send_to_campaign'].includes(f.action)
      ? f.action_payload
      : null,
});

/** Type radio and its sub-fields, shared by landing and offer modals. */
export function PageFields({
  form,
  set,
  errors,
  urlLabel,
  local,
}: {
  form: PageForm;
  set: (k: keyof PageForm, v: string) => void;
  errors: Record<string, string>;
  urlLabel: string;
  local: ReactNode;
}) {
  return (
    <>
      <Field label="Type">
        <Segmented name="Type" options={PAGE_TYPES} value={form.type} onChange={(v) => set('type', v)} />
      </Field>
      {form.type === 'local' && local}
      {form.type === 'redirect' && (
        <Field label="Redirect type">
          <Select value={form.redirect_type} onChange={(e) => set('redirect_type', e.target.value)}>
            {REDIRECT_TYPES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {(form.type === 'redirect' || form.type === 'preload') && (
        <Field
          label={urlLabel}
          error={errors.url}
          hint={
            <>
              Macros such as <code>{'{subid}'}</code>, <code>{'{campaign_id}'}</code>,{' '}
              <code>{'{sub_id_1}'}</code> are replaced on each click. A parameter name set in the traffic
              source wins: with Facebook, <code>{'{campaign_id}'}</code> is the campaign ID from the link.{' '}
              <code>{'{param:NAME}'}</code> always gives a link parameter as it came in.
            </>
          }
        >
          <Input
            value={form.url}
            placeholder="https://example.com/?sub={subid}"
            onChange={(e) => set('url', e.target.value)}
          />
        </Field>
      )}
      {form.type === 'action' && (
        <>
          <Field label="Action" error={errors.action}>
            <Select value={form.action} onChange={(e) => set('action', e.target.value)}>
              {ACTIONS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          {(form.action === 'show_text' || form.action === 'show_html') && (
            <Field label={form.action === 'show_text' ? 'Text' : 'HTML'}>
              <Textarea
                rows={5}
                value={form.action_payload}
                onChange={(e) => set('action_payload', e.target.value)}
              />
            </Field>
          )}
          {form.action === 'send_to_campaign' && (
            <Field
              label="Campaign ID"
              hint="Campaigns arrive in the next phase; enter the campaign ID for now."
            >
              <Input value={form.action_payload} onChange={(e) => set('action_payload', e.target.value)} />
            </Field>
          )}
        </>
      )}
    </>
  );
}

/** ZIP picker for local landings/offers. Uploads now when the item exists, else after the first save. */
export function ZipUpload({
  file,
  onFile,
  folder,
  folderPrefix,
  fileCount,
}: {
  file: File | null;
  onFile: (f: File | null) => void;
  folder: string | null;
  folderPrefix: string;
  fileCount?: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <Field
        label="Archive"
        hint="ZIP with index.html at the root, up to 50 MB and 2,000 files. Only static files (HTML, CSS, JS, images, fonts, media) are kept."
      >
        <div className="upload-row">
          <Button type="button" onClick={() => ref.current?.click()}>
            <Upload size={15} /> {file ? 'Change file' : 'Upload ZIP'}
          </Button>
          <span className="muted">
            {file
              ? `${file.name} (${(file.size / 1024 / 1024).toFixed(2)} MB)`
              : folder
                ? `${fileCount ?? 0} files uploaded`
                : 'No file yet'}
          </span>
          <input
            ref={ref}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(e) => onFile(e.target.files?.[0] ?? null)}
          />
        </div>
      </Field>
      <Field label="Folder">
        <div className="prefixed">
          <span>{folderPrefix}/</span>
          <Input value={folder ?? 'created automatically'} disabled />
        </div>
      </Field>
    </>
  );
}
