import { useEffect, useState } from 'react';
import { useSaveUser, useUser } from '../../api/hooks';
import { ApiError } from '../../api/client';
import type { AccessLevel, Me, Role, Section, SectionPermission } from '../../api/types';
import { Modal } from '../../components/Modal';
import { Button, Field, Input, Select, Spinner } from '../../components/ui';
import { LANGUAGES, timeZones } from '../../lib/timezones';
import { toast } from '../../lib/toast';

const SECTIONS: { key: Section; label: string }[] = [
  { key: 'campaigns', label: 'Campaigns' },
  { key: 'offers', label: 'Offers' },
  { key: 'landings', label: 'Landing pages' },
  { key: 'sources', label: 'Traffic sources' },
  { key: 'networks', label: 'Affiliate networks' },
  { key: 'domains', label: 'Domains' },
  { key: 'reports', label: 'Reports' },
];

const LEVELS: { value: AccessLevel; label: string }[] = [
  { value: 'full', label: 'Full access' },
  { value: 'read_only', label: 'Read only' },
  { value: 'selected', label: 'To selected' },
  { value: 'created_and_selected', label: 'Created and selected' },
];

const ids = (s: string) =>
  s
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter((x) => /^\d+$/.test(x));

interface Form {
  login: string;
  password: string;
  role: Role;
  language: string;
  timezone: string;
  state: 'active' | 'disabled';
  perms: Record<Section, { enabled: boolean; level: AccessLevel; groups: string; items: string }>;
  hidden: string[];
}

function emptyForm(): Form {
  return {
    login: '',
    password: '',
    role: 'member',
    language: 'en',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    state: 'active',
    perms: Object.fromEntries(
      SECTIONS.map((s) => [s.key, { enabled: false, level: 'full' as AccessLevel, groups: '', items: '' }]),
    ) as Form['perms'],
    hidden: [],
  };
}

/** Create / edit a user: main fields, per-section access, hidden metrics (docs/AFT-UI-spec.md §8.10). */
export function UserEditor({ userId, me, onClose }: { userId: string | 'new'; me: Me; onClose: () => void }) {
  const isNew = userId === 'new';
  const existing = useUser(isNew ? null : userId);
  const save = useSaveUser();
  const [form, setForm] = useState<Form>(emptyForm);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const u = existing.data;
    if (!u) return;
    const f = emptyForm();
    for (const p of u.permissions) {
      if (p.level === 'none') continue;
      f.perms[p.section] = {
        enabled: true,
        level: p.level,
        groups: p.group_ids.join(', '),
        items: p.resource_ids.join(', '),
      };
    }
    setForm({
      ...f,
      login: u.login,
      role: u.role,
      language: u.language,
      timezone: u.timezone,
      state: u.state,
      hidden: u.hidden_metrics,
    });
  }, [existing.data]);

  const isSelf = !isNew && userId === me.user.id;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setPerm = (s: Section, patch: Partial<Form['perms'][Section]>) =>
    setForm((f) => ({ ...f, perms: { ...f.perms, [s]: { ...f.perms[s], ...patch } } }));

  const submit = () => {
    setErrors({});
    const permissions: SectionPermission[] = SECTIONS.filter((s) => form.perms[s.key].enabled).map((s) => {
      const p = form.perms[s.key];
      const scoped = p.level !== 'full';
      return {
        section: s.key,
        level: p.level,
        group_ids: scoped ? ids(p.groups) : [],
        resource_ids: scoped ? ids(p.items) : [],
      };
    });
    const fields: Record<string, unknown> = {
      login: form.login,
      role: form.role,
      language: form.language,
      timezone: form.timezone,
    };
    if (!isNew) fields.state = form.state;
    if (form.password) fields.password = form.password;
    save.mutate(
      {
        id: isNew ? undefined : userId,
        fields,
        permissions,
        hidden_metrics: form.role === 'admin' ? [] : form.hidden,
      },
      {
        onSuccess: () => {
          toast.success(isNew ? 'User created' : 'User saved');
          onClose();
        },
        onError: (e) => {
          if (e instanceof ApiError) {
            setErrors(e.details?.fields ?? {});
            toast.error(e.message);
          } else toast.error('Could not save the user');
        },
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isNew ? 'Create user' : `Edit user ${existing.data?.login ?? ''}`}
      width={760}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            onClick={submit}
            disabled={save.isPending || !form.login || (isNew && form.password.length < 10)}
          >
            {isNew ? 'Create' : 'Save'}
          </Button>
        </>
      }
    >
      {!isNew && existing.isLoading ? (
        <Spinner />
      ) : (
        <div className="form-grid">
          <Field label="Login" error={errors.login}>
            <Input value={form.login} autoComplete="off" onChange={(e) => set('login', e.target.value)} />
          </Field>
          <Field
            label="Password"
            error={errors.password}
            hint={isNew ? 'At least 10 characters' : 'Leave empty to keep the current password'}
          >
            <Input
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={(e) => set('password', e.target.value)}
            />
          </Field>
          <Field label="Language">
            <Select value={form.language} onChange={(e) => set('language', e.target.value)}>
              {LANGUAGES.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Time zone">
            <Select value={form.timezone} onChange={(e) => set('timezone', e.target.value)}>
              {timeZones().map((z) => (
                <option key={z}>{z}</option>
              ))}
            </Select>
          </Field>
          <Field label="Role">
            <Select value={form.role} disabled={isSelf} onChange={(e) => set('role', e.target.value as Role)}>
              <option value="member">Member</option>
              <option value="admin">Administrator</option>
            </Select>
          </Field>
          {!isNew && (
            <Field label="State">
              <Select
                value={form.state}
                disabled={isSelf}
                onChange={(e) => set('state', e.target.value as Form['state'])}
              >
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
              </Select>
            </Field>
          )}

          {form.role === 'member' && (
            <>
              <div className="form-section span-2">
                <h3>Access</h3>
                <p className="muted">
                  Members see only the sections ticked here. Group and item ids can be listed for the scoped
                  levels; pickers arrive with the catalogue pages in Phase 2.
                </p>
                <table className="table perm-table">
                  <tbody>
                    {SECTIONS.map((s) => {
                      const p = form.perms[s.key];
                      return (
                        <tr key={s.key}>
                          <td>
                            <label className="check">
                              <input
                                type="checkbox"
                                checked={p.enabled}
                                onChange={(e) => setPerm(s.key, { enabled: e.target.checked })}
                              />
                              {s.label}
                            </label>
                          </td>
                          <td>
                            <Select
                              value={p.level}
                              disabled={!p.enabled}
                              onChange={(e) => setPerm(s.key, { level: e.target.value as AccessLevel })}
                            >
                              {LEVELS.map((l) => (
                                <option key={l.value} value={l.value}>
                                  {l.label}
                                </option>
                              ))}
                            </Select>
                          </td>
                          <td>
                            {p.enabled && p.level !== 'full' && (
                              <div className="perm-scope">
                                <Input
                                  placeholder="Group ids"
                                  value={p.groups}
                                  onChange={(e) => setPerm(s.key, { groups: e.target.value })}
                                />
                                <Input
                                  placeholder="Item ids"
                                  value={p.items}
                                  onChange={(e) => setPerm(s.key, { items: e.target.value })}
                                />
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="form-section span-2">
                <h3>Reports restrictions</h3>
                <p className="muted">
                  Hidden metrics, and the metrics derived from them (profit, ROI, EPC…), are removed for this
                  user.
                </p>
                <div className="check-grid">
                  {me.hideable_metrics.map((m) => (
                    <label key={m.key} className="check">
                      <input
                        type="checkbox"
                        checked={form.hidden.includes(m.key)}
                        onChange={(e) =>
                          set(
                            'hidden',
                            e.target.checked
                              ? [...form.hidden, m.key]
                              : form.hidden.filter((h) => h !== m.key),
                          )
                        }
                      />
                      Hide {m.label}
                    </label>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}
