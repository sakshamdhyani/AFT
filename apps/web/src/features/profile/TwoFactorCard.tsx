import { useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../../api/client';
import { CopyButton } from '../../components/controls';
import { Button, Field, Input } from '../../components/ui';
import { toast } from '../../lib/toast';

type Step =
  | { s: 'idle' }
  | { s: 'scan'; secret: string; uri: string; qr: string }
  | { s: 'codes'; codes: string[] }
  | { s: 'disable' }
  | { s: 'renew' };

const message = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong');

/** Profile → Two-factor sign-in: set up an authenticator app, keep recovery codes, turn it off. */
export function TwoFactorCard({ enabled }: { enabled: boolean }) {
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>({ s: 'idle' });
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setPassword('');
    setCode('');
  }, [step.s]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(message(e));
    } finally {
      setBusy(false);
    }
  };
  const refreshMe = () => qc.invalidateQueries({ queryKey: ['me'] });

  const start = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api<{ secret: string; uri: string }>('/auth/2fa/setup', {
        method: 'POST',
        body: { password },
      });
      const qr = await QRCode.toDataURL(r.uri, { margin: 1, width: 200 });
      setStep({ s: 'scan', ...r, qr });
    });
  };
  const confirm = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api<{ recovery_codes: string[] }>('/auth/2fa/enable', {
        method: 'POST',
        body: { code },
      });
      setStep({ s: 'codes', codes: r.recovery_codes });
      toast.success('Two-factor sign-in is on. Other sessions were signed out.');
      await refreshMe();
    });
  };
  const disable = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await api('/auth/2fa/disable', { method: 'POST', body: { password, code } });
      setStep({ s: 'idle' });
      toast.success('Two-factor sign-in is off');
      await refreshMe();
    });
  };
  const renew = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const r = await api<{ recovery_codes: string[] }>('/auth/2fa/recovery-codes', {
        method: 'POST',
        body: { code },
      });
      setStep({ s: 'codes', codes: r.recovery_codes });
    });
  };

  return (
    <div className="card">
      <h2>Two-factor sign-in</h2>
      {step.s === 'codes' ? (
        <>
          <p className="small">
            Keep these recovery codes somewhere safe. Each one signs you in once if you lose your phone. They
            are not shown again.
          </p>
          <pre className="recovery-codes">{step.codes.join('\n')}</pre>
          <div className="row-actions">
            <CopyButton text={step.codes.join('\n')} />
            <Button onClick={() => setStep({ s: 'idle' })}>Done</Button>
          </div>
        </>
      ) : step.s === 'scan' ? (
        <form onSubmit={confirm}>
          <p className="small">
            Scan the code with an authenticator app (Google Authenticator, 1Password, Authy…), then enter the
            6-digit code it shows.
          </p>
          <img
            className="totp-qr"
            src={step.qr}
            alt="QR code for the authenticator app"
            width={200}
            height={200}
          />
          <p className="muted small">
            Can&apos;t scan? Enter this key: <code>{step.secret}</code> <CopyButton text={step.secret} />
          </p>
          <Field label="Code">
            <Input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              aria-label="Code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <div className="row-actions">
            <Button onClick={() => setStep({ s: 'idle' })}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={busy || code.trim().length < 6}>
              Turn on
            </Button>
          </div>
        </form>
      ) : enabled && step.s === 'disable' ? (
        <form onSubmit={disable}>
          <Field label="Password">
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label="Code" hint="From your app, or a recovery code.">
            <Input
              autoComplete="one-time-code"
              aria-label="Code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <div className="row-actions">
            <Button onClick={() => setStep({ s: 'idle' })}>Cancel</Button>
            <Button variant="danger" type="submit" disabled={busy || !password || !code.trim()}>
              Turn off
            </Button>
          </div>
        </form>
      ) : enabled && step.s === 'renew' ? (
        <form onSubmit={renew}>
          <Field label="Code" hint="The old recovery codes stop working.">
            <Input
              autoFocus
              autoComplete="one-time-code"
              aria-label="Code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </Field>
          <div className="row-actions">
            <Button onClick={() => setStep({ s: 'idle' })}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={busy || !code.trim()}>
              New recovery codes
            </Button>
          </div>
        </form>
      ) : enabled ? (
        <>
          <p className="text-success small">On. Sign-in asks for a code from your authenticator app.</p>
          <div className="row-actions">
            <Button onClick={() => setStep({ s: 'renew' })}>New recovery codes</Button>
            <Button variant="danger" onClick={() => setStep({ s: 'disable' })}>
              Turn off
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={start}>
          <p className="muted small">
            Off. With it on, signing in also needs a code from an app on your phone.
          </p>
          <Field label="Password">
            <Input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Button variant="primary" type="submit" disabled={busy || !password}>
            Set up
          </Button>
        </form>
      )}
    </div>
  );
}
