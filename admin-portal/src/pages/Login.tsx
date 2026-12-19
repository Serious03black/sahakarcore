import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Lock, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { Button, ErrorBox, Field, Input, cx } from '@/components/ui';

const schema = z.object({ username: z.string().trim().min(1), password: z.string().min(1) });

export function LoginPage() {
  const { status, login, verifyMfa, logout } = useAuth();
  const { t, lang, setLang } = useI18n();
  const [err, setErr] = useState<unknown>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const { register, handleSubmit, formState } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  const onLogin = handleSubmit(async (v) => {
    setErr(null);
    try { await login(v.username, v.password); } catch (e) { setErr(e); }
  });
  const onMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try { await verifyMfa(code); } catch (x) { setErr(x); setCode(''); } finally { setBusy(false); }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-900 via-brand-800 to-brand-600 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center text-white">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-white/15 text-xl font-bold">S</div>
          <h1 className="text-2xl font-semibold">{t('app.name')}</h1>
          <p className="text-sm text-brand-100">{t('app.tagline')} · {t('app.admin')}</p>
        </div>
        <div className="rounded-xl bg-white p-6 shadow-xl">
          {status === 'mfa' ? (
            <form onSubmit={onMfa} className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-medium"><ShieldCheck className="h-5 w-5 text-brand-600" />{t('auth.mfaPrompt')}</div>
              <Field label={t('auth.mfaCode')} required>
                <Input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" autoFocus className="text-center text-lg tracking-[0.4em]" />
              </Field>
              {err ? <ErrorBox error={err} /> : null}
              <Button className="w-full" loading={busy} disabled={code.length !== 6}>{t('auth.verify')}</Button>
              <button type="button" onClick={() => logout()} className="w-full text-center text-xs text-slate-500 hover:underline">{t('c.back')}</button>
            </form>
          ) : (
            <form onSubmit={onLogin} className="space-y-4" noValidate>
              <Field label={t('auth.username')} required error={formState.errors.username && t('c.required')}>
                <Input {...register('username')} autoComplete="username" autoFocus />
              </Field>
              <Field label={t('auth.password')} required error={formState.errors.password && t('c.required')}>
                <Input type="password" {...register('password')} autoComplete="current-password" />
              </Field>
              {err ? <ErrorBox error={err} /> : null}
              <Button className="w-full" loading={formState.isSubmitting}><Lock className="h-4 w-4" />{t('auth.signIn')}</Button>
            </form>
          )}
        </div>
        <div className="mt-4 flex justify-center gap-1 text-xs">
          {(['en', 'mr'] as const).map((l) => (
            <button key={l} onClick={() => setLang(l)} className={cx('rounded px-2 py-1', lang === l ? 'bg-white text-brand-800' : 'text-brand-100 hover:bg-white/10')}>{l === 'en' ? 'English' : 'मराठी'}</button>
          ))}
        </div>
        <p className="mt-3 text-center text-[11px] text-brand-200">{t('auth.staffOnly')}</p>
      </div>
    </div>
  );
}
