import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useBranding, useLogin, useMe, useSetupStatus } from '../../api/hooks';
import { ApiError } from '../../api/client';
import { Button, Field, Input } from '../../components/ui';

export function LoginPage() {
  const me = useMe();
  const setup = useSetupStatus();
  const branding = useBranding().data;
  const login = useLogin();
  const navigate = useNavigate();
  const location = useLocation();
  const [form, setForm] = useState({ login: '', password: '', code: '' });
  const [needCode, setNeedCode] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  useEffect(() => {
    document.title = `Log in · ${branding?.app_name ?? 'AFT'}`;
  }, [branding]);

  if (me.data) return <Navigate to={from} replace />;
  if (setup.data?.needs_setup) return <Navigate to={`/setup${location.search}`} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const { code, ...creds } = form;
    login.mutate(needCode ? { ...creds, code } : creds, {
      onSuccess: () => navigate(from, { replace: true }),
      onError: (err) => {
        if (err instanceof ApiError && err.code === 'totp_required') {
          setNeedCode(true);
          return;
        }
        setError(err instanceof ApiError ? err.message : 'Login failed');
      },
    });
  };

  return (
    <div className="center-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="logo auth-logo">
          {branding?.logo ? (
            <img src={branding.logo} alt={branding.app_name} />
          ) : (
            (branding?.app_name ?? 'AFT')
          )}
        </div>
        <Field label="Login">
          <Input
            autoFocus
            autoComplete="username"
            value={form.login}
            onChange={(e) => setForm({ ...form, login: e.target.value })}
          />
        </Field>
        <Field label="Password">
          <Input
            type="password"
            autoComplete="current-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </Field>
        {needCode && (
          <Field label="Code" hint="From your authenticator app, or one of your recovery codes.">
            <Input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label="Code"
              value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value })}
            />
          </Field>
        )}
        {error && <div className="form-error">{error}</div>}
        <Button
          variant="primary"
          type="submit"
          disabled={login.isPending || !form.login || !form.password || (needCode && !form.code.trim())}
        >
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </div>
  );
}
