import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import { errorText, fieldErrors } from '../../api/entities';
import { CountrySelect } from '../../components/CountrySelect';
import { Modal } from '../../components/Modal';
import { Button, Field, Input, PageHeader, Spinner } from '../../components/ui';
import { countryName } from '../../lib/countries';
import { toast } from '../../lib/toast';

export interface GeoProfile {
  id: string;
  name: string;
  countries: string[];
  is_preset: boolean;
}

export const useGeoProfiles = (enabled = true) =>
  useQuery({
    queryKey: ['geo-profiles'],
    queryFn: () => api<{ items: GeoProfile[] }>('/geo-profiles').then((r) => r.items),
    staleTime: 60_000,
    enabled,
  });

/** Maintenance → Geo profiles (docs/AFT-UI-spec.md §4.17): named country sets for the Country filter. */
export function GeoProfilesPage() {
  const profiles = useGeoProfiles();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<GeoProfile | 'new' | null>(null);

  const remove = async (p: GeoProfile) => {
    if (!confirm(`Delete the geo profile "${p.name}"?`)) return;
    try {
      await api(`/geo-profiles/${p.id}`, { method: 'DELETE' });
      toast.success('Profile deleted');
      void qc.invalidateQueries({ queryKey: ['geo-profiles'] });
    } catch (e) {
      toast.error(errorText(e));
    }
  };

  return (
    <>
      <PageHeader title="Geo profiles">
        <Button variant="primary" onClick={() => setEditing('new')}>
          <Plus size={15} /> Create
        </Button>
      </PageHeader>
      <p className="muted">
        A profile is a named set of countries. Pick it in a flow&apos;s Country filter instead of listing the
        countries one by one; editing a profile updates every flow that uses it.
      </p>
      {profiles.isLoading ? (
        <Spinner />
      ) : (
        <table className="table grid">
          <thead>
            <tr>
              <th style={{ width: 260 }}>Name</th>
              <th>Countries</th>
              <th style={{ width: 80 }} />
            </tr>
          </thead>
          <tbody>
            {profiles.data?.map((p) => (
              <tr key={p.id}>
                <td>
                  <button className="link" onClick={() => setEditing(p)}>
                    {p.name}
                  </button>
                  {p.is_preset && <span className="badge">Preset</span>}
                </td>
                <td className="small" title={p.countries.map(countryName).join(', ')}>
                  <span className="muted">{p.countries.length}:</span> {p.countries.join(', ')}
                </td>
                <td className="cell-actions">
                  <button
                    className="icon-btn tiny"
                    aria-label={`Edit ${p.name}`}
                    onClick={() => setEditing(p)}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    className="icon-btn tiny danger"
                    aria-label={`Delete ${p.name}`}
                    onClick={() => void remove(p)}
                  >
                    <Trash2 size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {editing && (
        <ProfileEditor profile={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

function ProfileEditor({ profile, onClose }: { profile: GeoProfile | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(profile?.name ?? '');
  const [countries, setCountries] = useState<string[]>(profile?.countries ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    setErrors({});
    try {
      if (profile) await api(`/geo-profiles/${profile.id}`, { method: 'PATCH', body: { name, countries } });
      else await api('/geo-profiles', { method: 'POST', body: { name, countries } });
      toast.success(profile ? 'Profile saved' : 'Profile created');
      void qc.invalidateQueries({ queryKey: ['geo-profiles'] });
      onClose();
    } catch (e) {
      setErrors(fieldErrors(e));
      toast.error(errorText(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title={profile ? `Geo profile: ${profile.name}` : 'New geo profile'}
      width={640}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={saving || !name.trim() || !countries.length}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : profile ? 'Save' : 'Create'}
          </Button>
        </>
      }
    >
      <Field label="Name" error={errors.name}>
        <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label={`Countries (${countries.length})`} error={errors.countries}>
        <CountrySelect value={countries} onChange={setCountries} />
      </Field>
    </Modal>
  );
}
