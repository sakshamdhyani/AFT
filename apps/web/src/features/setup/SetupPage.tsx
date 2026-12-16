import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useSetup, useSetupStatus } from '../../api/hooks';
import { ApiError } from '../../api/client';
import { Button, Field, Input, Spinner } from '../../components/ui';

/** First-run wizard: create the first administrator with the one-time setup token. */
export function SetupPage() {
  const status = useSetupStatus();
  const setup = useSetup();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [form, setForm] = useState({
    setup_token: params.get('token') ?? '',
    login: '',
    password: '',
    confirm: '',
  });
  const [error, setError] = useState<string | null>(null);

  if (status.isLoading)
    return (
      <div className="center-page">
        <Spinner />
      </div>
    );
  if (status.data && !status.data.needs_setup) return <Navigate to="/login" replace />;

  const mismatch = form.confirm.length > 0 && form.confirm !== form.password;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setup.mutate(
      { setup_token: form.setup_token, login: form.login, password: form.password },
      {
        onSuccess: () => navigate('/', { replace: true }),
        onError: (err) => setError(err instanceof ApiError ? err.message : 'Setup failed'),
      },
    );
  };

  return (
    <div className="center-page">
      <form className="auth-card" onSubmit={submit}>
        <div className="logo auth-logo">AFT</div>
        <p className="muted">
          Create the administrator account. The setup token is printed by the installer (or in the API log in
          development).
        </p>
        <Field label="Setup token">
          <Input
            value={form.setup_token}
            onChange={(e) => setForm({ ...form, setup_token: e.target.value })}
          />
        </Field>
        <Field label="Login">
          <Input
            autoComplete="username"
            value={form.login}
            onChange={(e) => setForm({ ...form, login: e.target.value })}
          />
        </Field>
        <Field label="Password" hint="At least 10 characters">
          <Input
            type="password"
            autoComplete="new-password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </Field>
        <Field label="Repeat password" error={mismatch ? 'Passwords do not match' : undefined}>
          <Input
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
        </Field>
        {error && <div className="form-error">{error}</div>}
        <Button
          variant="primary"
          type="submit"
          disabled={
            setup.isPending || mismatch || !form.setup_token || !form.login || form.password.length < 10
          }
        >
          Create administrator
        </Button>
      </form>
    </div>
  );
}
