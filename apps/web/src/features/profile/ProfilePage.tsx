import { useState, type FormEvent } from 'react';
import { useUpdateMe } from '../../api/hooks';
import { ApiError } from '../../api/client';
import { useCurrentUser } from '../../app/AppRoutes';
import { Button, Field, Input, PageHeader, Select } from '../../components/ui';
import { LANGUAGES, timeZones } from '../../lib/timezones';
import { toast } from '../../lib/toast';
import { ApiKeysPanel } from '../users/ApiKeysPanel';
import { TwoFactorCard } from './TwoFactorCard';

export function ProfilePage() {
  const me = useCurrentUser();
  const update = useUpdateMe();
  const [prefs, setPrefs] = useState({ language: me.user.language, timezone: me.user.timezone });
  const [pw, setPw] = useState({ current_password: '', new_password: '', confirm: '' });

  const onError = (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Could not save');

  const savePrefs = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(prefs, { onSuccess: () => toast.success('Profile saved'), onError });
  };
  const savePassword = (e: FormEvent) => {
    e.preventDefault();
    update.mutate(
      { current_password: pw.current_password, new_password: pw.new_password },
      {
        onSuccess: () => {
          setPw({ current_password: '', new_password: '', confirm: '' });
          toast.success('Password changed. Other sessions were signed out.');
        },
        onError,
      },
    );
  };

  return (
    <>
      <PageHeader title="Profile" />
      <div className="cards">
        <form className="card" onSubmit={savePrefs}>
          <h2>{me.user.login}</h2>
          <Field label="Language">
            <Select value={prefs.language} onChange={(e) => setPrefs({ ...prefs, language: e.target.value })}>
              {LANGUAGES.map((l) => (
                <option key={l.value} value={l.value}>
                  {l.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Time zone">
            <Select value={prefs.timezone} onChange={(e) => setPrefs({ ...prefs, timezone: e.target.value })}>
              {timeZones().map((z) => (
                <option key={z}>{z}</option>
              ))}
            </Select>
          </Field>
          <Button variant="primary" type="submit" disabled={update.isPending}>
            Save
          </Button>
        </form>
        <form className="card" onSubmit={savePassword}>
          <h2>Change password</h2>
          <Field label="Current password">
            <Input
              type="password"
              autoComplete="current-password"
              value={pw.current_password}
              onChange={(e) => setPw({ ...pw, current_password: e.target.value })}
            />
          </Field>
          <Field label="New password" hint="At least 10 characters">
            <Input
              type="password"
              autoComplete="new-password"
              value={pw.new_password}
              onChange={(e) => setPw({ ...pw, new_password: e.target.value })}
            />
          </Field>
          <Field
            label="Repeat new password"
            error={pw.confirm && pw.confirm !== pw.new_password ? 'Passwords do not match' : undefined}
          >
            <Input
              type="password"
              autoComplete="new-password"
              value={pw.confirm}
              onChange={(e) => setPw({ ...pw, confirm: e.target.value })}
            />
          </Field>
          <Button
            variant="primary"
            type="submit"
            disabled={
              update.isPending ||
              !pw.current_password ||
              pw.new_password.length < 10 ||
              pw.confirm !== pw.new_password
            }
          >
            Change password
          </Button>
        </form>
        <TwoFactorCard enabled={!!me.user.totp_enabled} />
        <div className="card">
          <h2>API keys</h2>
          <ApiKeysPanel userId={me.user.id} />
        </div>
      </div>
    </>
  );
}
