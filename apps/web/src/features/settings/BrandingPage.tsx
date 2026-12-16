import { useQueryClient } from '@tanstack/react-query';
import { strongShade } from '../../lib/branding';
import { Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useBranding } from '../../api/hooks';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import type { Branding } from '../../api/types';
import { Button, Field, Input, PageHeader, Spinner } from '../../components/ui';
import { toast } from '../../lib/toast';

const DEFAULT_COLOR = '#4cc15a';

/** The button shade the panel will use for this colour (white text, AA contrast). */
const previewStrong = (hex: string) =>
  `#${strongShade([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)))
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')}`;

function readImage(file: File, maxKb: number): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(file.type))
      return reject(new Error('Use a PNG, JPEG, WebP, ICO or SVG image'));
    if (file.size > maxKb * 1024) return reject(new Error(`The image must be at most ${maxKb} KB`));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file'));
    r.readAsDataURL(file);
  });
}

function ImagePick({
  label,
  hint,
  value,
  maxKb,
  onChange,
  error,
}: {
  label: string;
  hint: string;
  value: string | null;
  maxKb: number;
  onChange: (v: string | null) => void;
  error?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <Field label={label} hint={hint} error={error}>
      <div className="image-pick">
        <div className="image-pick-preview">
          {value ? <img src={value} alt="" /> : <span className="muted">None</span>}
        </div>
        <Button type="button" onClick={() => ref.current?.click()}>
          <Upload size={15} /> Upload
        </Button>
        {value && (
          <Button type="button" variant="ghost" onClick={() => onChange(null)}>
            <X size={15} /> Remove
          </Button>
        )}
        <input
          ref={ref}
          type="file"
          hidden
          accept="image/png,image/jpeg,image/webp,image/svg+xml,image/x-icon,.ico"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f)
              readImage(f, maxKb)
                .then(onChange)
                .catch((err: Error) => toast.error(err.message));
          }}
        />
      </div>
    </Field>
  );
}

/** Settings → Branding: product name, logo, primary colour, favicon. */
export function BrandingPage() {
  const qc = useQueryClient();
  const q = useBranding();
  const [draft, setDraft] = useState<Branding | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (q.data) setDraft(q.data);
  }, [q.data]);

  if (!q.data || !draft) return <Spinner />;
  const dirty = JSON.stringify(draft) !== JSON.stringify(q.data);
  const set = <K extends keyof Branding>(k: K, v: Branding[K]) => setDraft((d) => (d ? { ...d, [k]: v } : d));

  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      const body = Object.fromEntries(
        Object.entries(draft).filter(([k, v]) => v !== q.data[k as keyof Branding]),
      );
      const next = await api<Branding>('/settings/branding', { method: 'PATCH', body });
      qc.setQueryData(['branding'], next);
      toast.success('Branding saved');
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title="Branding">
        <Button variant="primary" disabled={!dirty || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </PageHeader>
      <div className="settings-card">
        <Field
          label="Name"
          hint="Shown in the top bar, on the login page and in browser tabs."
          error={errors.app_name}
        >
          <Input
            value={draft.app_name}
            maxLength={40}
            onChange={(e) => set('app_name', e.target.value)}
            style={{ maxWidth: 320 }}
          />
        </Field>
        <Field label="Primary colour" hint="Buttons, links and highlights." error={errors.primary_color}>
          <div className="row-actions" style={{ marginTop: 0 }}>
            <input
              type="color"
              className="color-input"
              aria-label="Primary colour picker"
              value={/^#[0-9a-f]{6}$/i.test(draft.primary_color) ? draft.primary_color : DEFAULT_COLOR}
              onChange={(e) => set('primary_color', e.target.value)}
            />
            <Input
              value={draft.primary_color}
              onChange={(e) => set('primary_color', e.target.value.trim())}
              style={{ maxWidth: 120 }}
              aria-label="Primary colour"
            />
            {draft.primary_color.toLowerCase() !== DEFAULT_COLOR && (
              <Button type="button" variant="ghost" onClick={() => set('primary_color', DEFAULT_COLOR)}>
                Reset
              </Button>
            )}
          </div>
        </Field>
        <ImagePick
          label="Logo"
          hint="Replaces the name in the top bar. About 120 × 28 px; up to 256 KB."
          value={draft.logo}
          maxKb={256}
          onChange={(v) => set('logo', v)}
          error={errors.logo}
        />
        <ImagePick
          label="Favicon"
          hint="The browser tab icon. A square PNG, ICO or SVG; up to 64 KB."
          value={draft.favicon}
          maxKb={64}
          onChange={(v) => set('favicon', v)}
          error={errors.favicon}
        />
      </div>
      <h2 className="section-title">Preview</h2>
      <div
        className="brand-preview"
        style={
          /^#[0-9a-f]{6}$/i.test(draft.primary_color)
            ? {
                ['--primary' as string]: draft.primary_color,
                ['--primary-strong' as string]: previewStrong(draft.primary_color),
              }
            : undefined
        }
      >
        <div className="brand-preview-bar">
          <span className="logo">
            {draft.logo ? <img src={draft.logo} alt="" /> : draft.app_name || 'AFT'}
          </span>
        </div>
        <div className="brand-preview-body">
          <button
            className="btn btn-primary"
            type="button"
            style={
              /^#[0-9a-f]{6}$/i.test(draft.primary_color)
                ? {
                    background: previewStrong(draft.primary_color),
                    borderColor: previewStrong(draft.primary_color),
                  }
                : undefined
            }
          >
            Create
          </button>
          <a href="#preview" onClick={(e) => e.preventDefault()} style={{ color: draft.primary_color }}>
            A link
          </a>
        </div>
      </div>
    </>
  );
}
