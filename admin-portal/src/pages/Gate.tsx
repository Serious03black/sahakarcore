import { useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { Button, Card, ErrorBox, Field, Input, Notice } from '@/components/ui';

/** Forced steps before the portal unlocks: password change, then MFA enrolment. */
export function GatePage() {
  const { gate, logout } = useAuth();
  const { t } = useI18n();
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-md space-y-3">
        {gate === 'change-password' ? <ChangePasswordForm forced /> : <MfaSetup forced />}
        <button onClick={() => logout()} className="w-full text-center text-xs text-slate-500 hover:underline">{t('c.logout')}</button>
      </div>
    </div>
  );
}

export function ChangePasswordForm({ forced }: { forced?: boolean }) {
  const { reload } = useAuth();
  const { t } = useI18n();
  const [cur, setCur] = useState('');
  const [nw, setNw] = useState('');
  const [cf, setCf] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const mismatch = cf !== '' && nw !== cf;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mismatch) return;
    setBusy(true);
    setErr(null);
    try {
      await api.post('/auth/change-password', { currentPassword: cur, newPassword: nw });
      setCur(''); setNw(''); setCf('');
      setDone(true);
      await reload();
    } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  return (
    <Card title={<span className="flex items-center gap-2"><KeyRound className="h-4 w-4" />{t('auth.changePassword')}</span>}>
      <form onSubmit={submit} className="space-y-3">
        {forced && <Notice kind="warn">{t('auth.mustChange')}</Notice>}
        {done && !forced && <Notice kind="success">{t('auth.passwordChanged')}</Notice>}
        <Field label={t('auth.currentPassword')} required><Input type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></Field>
        <Field label={t('auth.newPassword')} required hint={t('auth.policyHint')}><Input type="password" value={nw} onChange={(e) => setNw(e.target.value)} autoComplete="new-password" /></Field>
        <Field label={t('auth.confirmPassword')} required error={mismatch ? t('auth.passwordsMismatch') : undefined}><Input type="password" value={cf} onChange={(e) => setCf(e.target.value)} autoComplete="new-password" /></Field>
        {err ? <ErrorBox error={err} /> : null}
        <Button loading={busy} disabled={!cur || !nw || mismatch || !cf}>{t('c.save')}</Button>
      </form>
    </Card>
  );
}

export function MfaSetup({ forced }: { forced?: boolean }) {
  const { reload, me } = useAuth();
  const { t } = useI18n();
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState('');
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true); setErr(null);
    try { setSetup(await api.post('/auth/mfa/setup')); } catch (x) { setErr(x); } finally { setBusy(false); }
  };
  const enable = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await api.post('/auth/mfa/enable', { code }); setSetup(null); await reload(); } catch (x) { setErr(x); setCode(''); } finally { setBusy(false); }
  };
  if (me?.mfaEnabled && !forced) return <Notice kind="success">{t('auth.mfaEnabled')}</Notice>;
  return (
    <Card title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" />{t('auth.mfaSetup')}</span>}>
      <div className="space-y-3 text-sm">
        {forced && <Notice kind="warn">{t('auth.mfaRequiredNotice')}</Notice>}
        <p className="text-slate-600">{t('auth.mfaSetupHelp')}</p>
        {!setup ? (
          <Button onClick={start} loading={busy}>{t('auth.mfaStart')}</Button>
        ) : (
          <form onSubmit={enable} className="space-y-3">
            <div className="rounded-md bg-slate-50 p-3">
              <div className="text-xs text-slate-500">{t('auth.secretKey')}</div>
              <div className="break-all font-mono text-sm font-semibold tracking-wider">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</div>
              <a href={setup.otpauthUrl} className="mt-2 inline-block text-xs text-brand-700 underline">{t('auth.openInApp')}</a>
            </div>
            <Field label={t('auth.mfaCode')} required>
              <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" className="tracking-[0.3em]" />
            </Field>
            <Button loading={busy} disabled={code.length !== 6}>{t('auth.enable')}</Button>
          </form>
        )}
        {err ? <ErrorBox error={err} /> : null}
      </div>
    </Card>
  );
}
