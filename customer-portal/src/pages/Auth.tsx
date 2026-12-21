import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import { Button, ErrorBox, Field, Input, Notice, Select } from '@/components/ui';

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const { t, lang, setLang } = useI18n();
  return (
    <div className="flex min-h-screen flex-col items-center bg-gradient-to-b from-brand-700 to-brand-900 px-4 pb-10 pt-12">
      <div className="mb-6 flex flex-col items-center text-white">
        <img src="/icon.svg" alt="" className="mb-3 h-14 w-14 rounded-2xl shadow-lg" />
        <div className="text-lg font-semibold">{t('app.name')}</div>
        <div className="text-xs text-white/70">{t('app.customer')}</div>
      </div>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl">
        <h1 className="text-lg font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
        <div className="mt-4">{children}</div>
      </div>
      <button type="button" className="mt-6 text-sm text-white/80 underline" onClick={() => setLang(lang === 'en' ? 'mr' : 'en')}>{lang === 'en' ? 'मराठी' : 'English'}</button>
    </div>
  );
}

// Mirrors the server policy (min length setting, letters + digits); the server stays the authority.
const passwordRule = z.string().min(10, 'auth.policyHint').max(128).regex(/[A-Za-z]/, 'auth.policyHint').regex(/[0-9]/, 'auth.policyHint');

export function LoginPage() {
  const { t } = useI18n();
  const { login, verifyLoginOtp, resendLoginOtp } = useAuth();
  const [sp] = useSearchParams();
  const [error, setError] = useState<unknown>(null);
  const [otpChallenge, setOtpChallenge] = useState<{ otpToken: string; target: string } | null>(null);
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);

  const schema = z.object({ username: z.string().trim().min(1, 'c.required'), password: z.string().min(1, 'c.required') });
  const f = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { username: sp.get('no') ?? '', password: '' } });

  const otpSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'auth.codeInvalid') });
  const otpForm = useForm<z.infer<typeof otpSchema>>({ resolver: zodResolver(otpSchema), defaultValues: { code: '' } });

  const submit = f.handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await login(v.username.toUpperCase(), v.password);
      if (r.otpRequired && r.otpToken) {
        const target = [r.maskedMobile, r.maskedEmail].filter(Boolean).join(' / ') || t('auth.registeredContact');
        otpForm.reset({ code: '' });
        setResent(false);
        setOtpChallenge({ otpToken: r.otpToken, target });
      }
    } catch (e) { setError(e); }
  });

  const submitOtp = otpForm.handleSubmit(async (v) => {
    if (!otpChallenge) return;
    setError(null);
    setResent(false);
    try {
      await verifyLoginOtp(otpChallenge.otpToken, v.code);
    } catch (e) { setError(e); }
  });

  const handleResend = async () => {
    if (!otpChallenge) return;
    setError(null);
    setResent(false);
    setResending(true);
    try {
      await resendLoginOtp(otpChallenge.otpToken);
      setResent(true);
    } catch (e) {
      setError(e);
    } finally {
      setResending(false);
    }
  };

  if (otpChallenge) {
    return (
      <Shell title={t('auth.otpVerifyTitle')} subtitle={t('auth.otpSentTo', { target: otpChallenge.target })}>
        <form onSubmit={submitOtp} className="space-y-3" noValidate>
          {resent && <Notice kind="success">{t('auth.otpResent')}</Notice>}
          <Field label={t('auth.otpLabel')} error={otpForm.formState.errors.code && t(otpForm.formState.errors.code.message!)}>
            <Input className="h-11 tracking-widest" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus {...otpForm.register('code')} />
          </Field>
          {!!error && <ErrorBox error={error} />}
          <Button type="submit" className="h-11 w-full" loading={otpForm.formState.isSubmitting}>{t('auth.verifyAndSignIn')}</Button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-brand-700 hover:underline disabled:opacity-50" disabled={resending} onClick={handleResend}>
              {resending ? t('c.loading') : t('auth.resendOtp')}
            </button>
            <button type="button" className="text-slate-500 hover:underline" onClick={() => { setOtpChallenge(null); setError(null); setResent(false); }}>
              {t('c.back')}
            </button>
          </div>
        </form>
      </Shell>
    );
  }

  return (
    <Shell title={t('auth.signIn')} subtitle={t('auth.signInHelp')}>
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label={t('auth.customerNo')} error={f.formState.errors.username && t(f.formState.errors.username.message!)}>
          <Input className="h-11 uppercase" autoComplete="username" autoCapitalize="characters" {...f.register('username')} />
        </Field>
        <Field label={t('auth.password')} error={f.formState.errors.password && t(f.formState.errors.password.message!)}>
          <Input className="h-11" type="password" autoComplete="current-password" {...f.register('password')} />
        </Field>
        {!!error && <ErrorBox error={error} />}
        <Button type="submit" className="h-11 w-full" loading={f.formState.isSubmitting}>{t('auth.signIn')}</Button>
      </form>
      <div className="mt-4 flex justify-between text-sm">
        <Link className="text-brand-700 hover:underline" to="/signup">{t('auth.signupLink')}</Link>
        <Link className="text-brand-700 hover:underline" to="/forgot-password">{t('auth.forgot')}</Link>
      </div>
      <div className="mt-2 text-center text-xs">
        <Link className="text-slate-500 hover:underline" to="/activate">{t('auth.activateBranchLink')}</Link>
      </div>
    </Shell>
  );
}

/** Shared form for password reset: customer no + 6-digit code + new password. */
function CodePasswordForm({ path, done, initialNo }: { path: string; done: string; initialNo?: string }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState(false);
  const schema = z.object({
    customerNo: z.string().trim().min(3, 'c.required').max(20),
    code: z.string().regex(/^\d{6}$/, 'auth.codeInvalid'),
    newPassword: passwordRule,
    confirm: z.string(),
  }).refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'auth.passwordsMismatch' });
  const f = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { customerNo: initialNo ?? '', code: '', newPassword: '', confirm: '' } });
  const e = f.formState.errors;
  const submit = f.handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post(path, { customerNo: v.customerNo.toUpperCase(), code: v.code, newPassword: v.newPassword });
      setOk(true);
    } catch (err) { setError(err); }
  });
  if (ok) return (
    <div className="space-y-4">
      <Notice kind="success">{t(done)}</Notice>
      <Button className="h-11 w-full" onClick={() => nav('/login')}>{t('auth.signIn')}</Button>
    </div>
  );
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <Field label={t('auth.customerNo')} error={e.customerNo && t(e.customerNo.message!)}><Input className="h-11 uppercase" {...f.register('customerNo')} /></Field>
      <Field label={t('auth.code')} error={e.code && t(e.code.message!)}><Input className="h-11 tracking-widest" inputMode="numeric" maxLength={6} autoComplete="one-time-code" {...f.register('code')} /></Field>
      <Field label={t('auth.newPassword')} hint={t('auth.policyHint')} error={e.newPassword && t(e.newPassword.message!)}><Input className="h-11" type="password" autoComplete="new-password" {...f.register('newPassword')} /></Field>
      <Field label={t('auth.confirmPassword')} error={e.confirm && t(e.confirm.message!)}><Input className="h-11" type="password" autoComplete="new-password" {...f.register('confirm')} /></Field>
      {!!error && <ErrorBox error={error} />}
      <Button type="submit" className="h-11 w-full" loading={f.formState.isSubmitting}>{t('c.submit')}</Button>
      <div className="text-center text-sm"><Link className="text-brand-700 hover:underline" to="/login">{t('auth.backToLogin')}</Link></div>
    </form>
  );
}

/** 3-step mobile OTP self-signup: Mobile -> OTP -> Fill further details & Password. */
export function SignupPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  const [step, setStep] = useState<'mobile' | 'otp' | 'details' | 'done'>('mobile');
  const [error, setError] = useState<unknown>(null);
  const [otpChallenge, setOtpChallenge] = useState<{ otpToken: string; mobile: string; maskedMobile: string } | null>(null);
  const [signupToken, setSignupToken] = useState<string>('');
  const [createdCustomerNo, setCreatedCustomerNo] = useState<string>('');
  const [copiedNo, setCopiedNo] = useState(false);
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);

  const mobileSchema = z.object({ mobile: z.string().regex(/^\d{10}$/, 'auth.mobileInvalid') });
  const mobileForm = useForm<z.infer<typeof mobileSchema>>({ resolver: zodResolver(mobileSchema), defaultValues: { mobile: '' } });

  const otpSchema = z.object({ code: z.string().regex(/^\d{6}$/, 'auth.codeInvalid') });
  const otpForm = useForm<z.infer<typeof otpSchema>>({ resolver: zodResolver(otpSchema), defaultValues: { code: '' } });

  const detailsSchema = z.object({
    fullName: z.string().trim().min(2, 'c.required').max(120),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'c.required'),
    gender: z.enum(['MALE', 'FEMALE', 'OTHER']),
    email: z.string().trim().email('c.invalid').max(160).optional().or(z.literal('')),
    line1: z.string().trim().min(3, 'c.required').max(160),
    city: z.string().trim().min(2, 'c.required').max(80),
    state: z.string().trim().min(2, 'c.required').max(80),
    pincode: z.string().trim().regex(/^\d{6}$/, 'auth.pincodeInvalid'),
    referralCode: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{6,12}$/, 'auth.referralCodeInvalid').optional().or(z.literal('')),
    password: passwordRule,
    confirm: z.string(),
  }).refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'auth.passwordsMismatch' });
  const detailsForm = useForm<z.infer<typeof detailsSchema>>({
    resolver: zodResolver(detailsSchema),
    defaultValues: { fullName: '', dateOfBirth: '', gender: 'MALE', email: '', line1: '', city: '', state: 'Maharashtra', pincode: '', referralCode: '', password: '', confirm: '' },
  });

  const submitMobile = mobileForm.handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.post<{ sent: boolean; otpToken: string; maskedMobile: string }>('/auth/customer/signup/request-otp', { mobile: v.mobile });
      setOtpChallenge({ otpToken: r.otpToken, mobile: v.mobile, maskedMobile: r.maskedMobile });
      otpForm.reset({ code: '' });
      setResent(false);
      setStep('otp');
    } catch (e) { setError(e); }
  });

  const submitOtp = otpForm.handleSubmit(async (v) => {
    if (!otpChallenge) return;
    setError(null);
    setResent(false);
    try {
      const r = await api.post<{ verified: boolean; signupToken: string }>('/auth/customer/signup/verify-otp', { otpToken: otpChallenge.otpToken, code: v.code });
      setSignupToken(r.signupToken);
      setStep('details');
    } catch (e) { setError(e); }
  });

  const handleResend = async () => {
    if (!otpChallenge) return;
    setError(null);
    setResent(false);
    setResending(true);
    try {
      const r = await api.post<{ sent: boolean; otpToken: string; maskedMobile: string }>('/auth/customer/signup/request-otp', { mobile: otpChallenge.mobile });
      setOtpChallenge({ otpToken: r.otpToken, mobile: otpChallenge.mobile, maskedMobile: r.maskedMobile });
      setResent(true);
    } catch (e) {
      setError(e);
    } finally {
      setResending(false);
    }
  };

  const submitDetails = detailsForm.handleSubmit(async (v) => {
    setError(null);
    try {
      const r = await api.post<{ registered: boolean; customerNo: string }>('/auth/customer/signup/complete', {
        signupToken,
        fullName: v.fullName,
        dateOfBirth: v.dateOfBirth,
        gender: v.gender,
        email: v.email || undefined,
        referralCode: v.referralCode ? v.referralCode.trim().toUpperCase() : undefined,
        address: { line1: v.line1, city: v.city, state: v.state, pincode: v.pincode },
        password: v.password,
      });
      setCreatedCustomerNo(r.customerNo);
      setStep('done');
    } catch (e) { setError(e); }
  });

  if (step === 'done') {
    const copyNo = async () => {
      try { await navigator.clipboard.writeText(createdCustomerNo); setCopiedNo(true); } catch { /* clipboard unavailable */ }
    };
    return (
      <Shell title={t('auth.signupTitle')}>
        <div className="space-y-4">
          <Notice kind="success">{t('auth.signupDone', { customerNo: createdCustomerNo })}</Notice>
          <Button variant="secondary" className="h-10 w-full" onClick={copyNo}>{copiedNo ? t('ref.copied') : t('auth.copyCustomerNo')}</Button>
          <Button className="h-11 w-full" onClick={() => nav(`/login?no=${encodeURIComponent(createdCustomerNo)}`)}>{t('auth.signIn')}</Button>
        </div>
      </Shell>
    );
  }

  if (step === 'details') {
    const de = detailsForm.formState.errors;
    return (
      <Shell title={t('auth.detailsTitle')} subtitle={t('auth.detailsHelp')}>
        <form onSubmit={submitDetails} className="space-y-3" noValidate>
          <Field label={t('c.name')} required error={de.fullName && t(de.fullName.message!)}>
            <Input className="h-11" autoFocus {...detailsForm.register('fullName')} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('cust.dob')} required error={de.dateOfBirth && t(de.dateOfBirth.message!)}>
              <Input className="h-11" type="date" {...detailsForm.register('dateOfBirth')} />
            </Field>
            <Field label={t('cust.gender')} required error={de.gender && t(de.gender.message!)}>
              <Select className="h-11" {...detailsForm.register('gender')}>
                <option value="MALE">{t('gender.MALE')}</option>
                <option value="FEMALE">{t('gender.FEMALE')}</option>
                <option value="OTHER">{t('gender.OTHER')}</option>
              </Select>
            </Field>
          </div>
          <Field label={t('c.email')} error={de.email && t(de.email.message!)}>
            <Input className="h-11" type="email" {...detailsForm.register('email')} />
          </Field>
          <Field label={t('auth.addressLine1')} required error={de.line1 && t(de.line1.message!)}>
            <Input className="h-11" {...detailsForm.register('line1')} />
          </Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('auth.city')} required error={de.city && t(de.city.message!)}>
              <Input className="h-11" {...detailsForm.register('city')} />
            </Field>
            <Field label={t('auth.pincode')} required error={de.pincode && t(de.pincode.message!)}>
              <Input className="h-11" inputMode="numeric" maxLength={6} {...detailsForm.register('pincode')} />
            </Field>
          </div>
          <Field label={t('auth.state')} required error={de.state && t(de.state.message!)}>
            <Input className="h-11" {...detailsForm.register('state')} />
          </Field>
          <Field label={t('auth.referralCode')} hint={t('auth.referralCodeHint')} error={de.referralCode && t(de.referralCode.message!)}>
            <Input className="h-11 uppercase" maxLength={12} autoCapitalize="characters" {...detailsForm.register('referralCode')} />
          </Field>
          <Field label={t('auth.newPassword')} required hint={t('auth.policyHint')} error={de.password && t(de.password.message!)}>
            <Input className="h-11" type="password" autoComplete="new-password" {...detailsForm.register('password')} />
          </Field>
          <Field label={t('auth.confirmPassword')} required error={de.confirm && t(de.confirm.message!)}>
            <Input className="h-11" type="password" autoComplete="new-password" {...detailsForm.register('confirm')} />
          </Field>
          {!!error && <ErrorBox error={error} />}
          <Button type="submit" className="h-11 w-full" loading={detailsForm.formState.isSubmitting}>{t('auth.completeSignup')}</Button>
        </form>
      </Shell>
    );
  }

  if (step === 'otp' && otpChallenge) {
    const oe = otpForm.formState.errors;
    return (
      <Shell title={t('auth.otpVerifyTitle')} subtitle={t('auth.otpSentTo', { target: otpChallenge.maskedMobile })}>
        <form onSubmit={submitOtp} className="space-y-3" noValidate>
          {resent && <Notice kind="success">{t('auth.otpResent')}</Notice>}
          <Field label={t('auth.otpLabel')} error={oe.code && t(oe.code.message!)}>
            <Input className="h-11 tracking-widest" inputMode="numeric" maxLength={6} autoComplete="one-time-code" autoFocus {...otpForm.register('code')} />
          </Field>
          {!!error && <ErrorBox error={error} />}
          <Button type="submit" className="h-11 w-full" loading={otpForm.formState.isSubmitting}>{t('auth.verifyOtp')}</Button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-brand-700 hover:underline disabled:opacity-50" disabled={resending} onClick={handleResend}>
              {resending ? t('c.loading') : t('auth.resendOtp')}
            </button>
            <button type="button" className="text-slate-500 hover:underline" onClick={() => { setStep('mobile'); setError(null); setResent(false); }}>
              {t('c.back')}
            </button>
          </div>
        </form>
      </Shell>
    );
  }

  const me = mobileForm.formState.errors;
  return (
    <Shell title={t('auth.signupTitle')} subtitle={t('auth.signupHelp')}>
      <form onSubmit={submitMobile} className="space-y-3" noValidate>
        <Field label={t('c.mobile')} error={me.mobile && t(me.mobile.message!)}>
          <Input className="h-11" inputMode="numeric" maxLength={10} autoFocus {...mobileForm.register('mobile')} />
        </Field>
        {!!error && <ErrorBox error={error} />}
        <Button type="submit" className="h-11 w-full" loading={mobileForm.formState.isSubmitting}>{t('auth.sendOtp')}</Button>
        <div className="flex justify-between text-sm">
          <Link className="text-brand-700 hover:underline" to="/login">{t('auth.backToLogin')}</Link>
          <Link className="text-brand-700 hover:underline" to="/activate">{t('auth.activate')}</Link>
        </div>
      </form>
    </Shell>
  );
}

export function ActivatePage() {
  const { t } = useI18n();
  return <Shell title={t('auth.activate')} subtitle={t('auth.activateHelp')}><CodePasswordForm path="/auth/customer/activate" done="auth.activated" /></Shell>;
}

export function ForgotPage() {
  const { t } = useI18n();
  const nav = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const schema = z.object({ customerNo: z.string().trim().min(3, 'c.required').max(20), mobile: z.string().regex(/^\d{10}$/, 'auth.mobileInvalid') });
  const f = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { customerNo: '', mobile: '' } });
  const e = f.formState.errors;
  const submit = f.handleSubmit(async (v) => {
    setError(null);
    try {
      await api.post('/auth/customer/forgot-password', { customerNo: v.customerNo.toUpperCase(), mobile: v.mobile });
      nav(`/reset-password?no=${encodeURIComponent(v.customerNo.toUpperCase())}`);
    } catch (err) { setError(err); }
  });
  return (
    <Shell title={t('auth.forgot')} subtitle={t('auth.forgotHelp')}>
      <form onSubmit={submit} className="space-y-3" noValidate>
        <Field label={t('auth.customerNo')} error={e.customerNo && t(e.customerNo.message!)}><Input className="h-11 uppercase" {...f.register('customerNo')} /></Field>
        <Field label={t('auth.registeredMobile')} error={e.mobile && t(e.mobile.message!)}><Input className="h-11" inputMode="numeric" maxLength={10} {...f.register('mobile')} /></Field>
        {!!error && <ErrorBox error={error} />}
        <Button type="submit" className="h-11 w-full" loading={f.formState.isSubmitting}>{t('auth.sendCode')}</Button>
        <div className="flex justify-between text-sm">
          <Link className="text-brand-700 hover:underline" to="/login">{t('auth.backToLogin')}</Link>
          <Link className="text-brand-700 hover:underline" to="/reset-password">{t('auth.haveCode')}</Link>
        </div>
      </form>
    </Shell>
  );
}

export function ResetPage() {
  const { t } = useI18n();
  const [sp] = useSearchParams();
  return (
    <Shell title={t('auth.reset')} subtitle={t('auth.resetHelp')}>
      <CodePasswordForm path="/auth/customer/reset-password" done="auth.resetDone" initialNo={sp.get('no') ?? ''} />
    </Shell>
  );
}

export function ChangePasswordForm({ onDone }: { onDone?: () => void }) {
  const { t } = useI18n();
  const { reload } = useAuth();
  const [error, setError] = useState<unknown>(null);
  const [ok, setOk] = useState(false);
  const schema = z.object({ currentPassword: z.string().min(1, 'c.required'), newPassword: passwordRule, confirm: z.string() })
    .refine((v) => v.newPassword === v.confirm, { path: ['confirm'], message: 'auth.passwordsMismatch' });
  const f = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: { currentPassword: '', newPassword: '', confirm: '' } });
  const e = f.formState.errors;
  const submit = f.handleSubmit(async (v) => {
    setError(null);
    setOk(false);
    try {
      await api.post('/auth/change-password', { currentPassword: v.currentPassword, newPassword: v.newPassword });
      f.reset();
      setOk(true);
      await reload();
      onDone?.();
    } catch (err) { setError(err); }
  });
  return (
    <form onSubmit={submit} className="space-y-3" noValidate>
      <Field label={t('auth.currentPassword')} error={e.currentPassword && t(e.currentPassword.message!)}><Input className="h-11" type="password" autoComplete="current-password" {...f.register('currentPassword')} /></Field>
      <Field label={t('auth.newPassword')} hint={t('auth.policyHint')} error={e.newPassword && t(e.newPassword.message!)}><Input className="h-11" type="password" autoComplete="new-password" {...f.register('newPassword')} /></Field>
      <Field label={t('auth.confirmPassword')} error={e.confirm && t(e.confirm.message!)}><Input className="h-11" type="password" autoComplete="new-password" {...f.register('confirm')} /></Field>
      {!!error && <ErrorBox error={error} />}
      {ok && <Notice kind="success">{t('auth.passwordChanged')}</Notice>}
      <Button type="submit" className="h-11 w-full" loading={f.formState.isSubmitting}>{t('auth.changePassword')}</Button>
    </form>
  );
}

export function ChangePasswordGate() {
  const { t } = useI18n();
  const { logout } = useAuth();
  return (
    <Shell title={t('auth.changePassword')} subtitle={t('auth.mustChange')}>
      <ChangePasswordForm />
      <button type="button" className="mt-4 w-full text-center text-sm text-slate-500 underline" onClick={logout}>{t('c.logout')}</button>
    </Shell>
  );
}
