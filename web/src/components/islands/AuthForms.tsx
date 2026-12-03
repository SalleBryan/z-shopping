import { useEffect, useState } from 'preact/hooks';
import { accountBackend, AccountError, type AccountBackend } from '@/lib/account';
import { createI18n } from '@/lib/i18n';
import { Button, Field, LocalPreviewNotice, Notice, PasswordField, Spinner, nextPath } from './ui';

type Mode = 'sign-in' | 'sign-up' | 'reset';
type Step = 'form' | 'confirm' | 'totp' | 'reset-code';

/** Sign in, create an account, or reset a password: one island, three pages. */
export default function AuthForms({ locale, mode, localCode }: { locale: string; mode: Mode; localCode: string }) {
  const i18n = createI18n(locale);
  const { t, href } = i18n;
  const [api, setApi] = useState<AccountBackend | null | undefined>(undefined);
  const [step, setStep] = useState<Step>('form');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('confirmed')) setInfo(t('auth.confirmed'));
    if (params.get('reset')) setInfo(t('auth.resetDone'));
    accountBackend().then(async (b) => {
      // Already signed in: carry on to where they were going.
      if (b && mode === 'sign-in' && (await b.current())) location.replace(nextPath(href('/account/')));
      setApi(b);
    });
  }, []);

  if (api === undefined) return <Spinner label={t('common.loading')} />;
  if (api === null) return <Notice>{t('auth.unavailable')}</Notice>;

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await work();
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
    } finally {
      setBusy(false);
    }
  };
  const keepNext = (path: string) => {
    const next = new URLSearchParams(location.search).get('next');
    return next ? `${path}${path.includes('?') ? '&' : '?'}next=${encodeURIComponent(next)}` : path;
  };

  const onSubmit = (e: Event) => {
    e.preventDefault();
    run(async () => {
      if (mode === 'sign-in' && step === 'form') {
        const r = await api.signIn(email.trim(), password);
        if (r.done) location.assign(nextPath(href('/account/')));
        else if (r.next === 'confirm-sign-up') setStep('confirm');
        else setStep('totp');
      } else if (step === 'totp') {
        const r = await api.confirmTotp(code.trim());
        if (r.done) location.assign(nextPath(href('/account/')));
      } else if (mode === 'sign-up' && step === 'form') {
        await api.signUp(email.trim(), password, name.trim());
        setStep('confirm');
      } else if (step === 'confirm') {
        await api.confirmSignUp(email.trim(), code.trim());
        location.assign(keepNext(href('/account/sign-in/?confirmed=1')));
      } else if (mode === 'reset' && step === 'form') {
        await api.requestReset(email.trim());
        setStep('reset-code');
      } else if (step === 'reset-code') {
        await api.confirmReset(email.trim(), code.trim(), password);
        location.assign(keepNext(href('/account/sign-in/?reset=1')));
      }
    });
  };

  const titles: Record<Step, [string, string]> = {
    form:
      mode === 'sign-in'
        ? [t('auth.signIn'), t('auth.signInLead')]
        : mode === 'sign-up'
          ? [t('auth.signUp'), t('auth.signUpLead')]
          : [t('auth.resetTitle'), t('auth.resetLead')],
    confirm: [t('auth.confirmTitle'), t('auth.codeSent', { email })],
    'reset-code': [t('auth.resetTitle'), t('auth.codeSent', { email })],
    totp: [t('auth.totpTitle'), t('auth.totpLead')],
  };
  const [title, lead] = titles[step];
  const submitLabel =
    step === 'form' ? (mode === 'sign-in' ? t('auth.signIn') : mode === 'sign-up' ? t('auth.signUp') : t('auth.sendCode')) : step === 'reset-code' ? t('auth.setPassword') : t('auth.confirm');

  return (
    <form onSubmit={onSubmit} class="flex flex-col gap-5" noValidate={false}>
      <div class="flex flex-col gap-2">
        <h1 class="font-display text-display-s">{title}</h1>
        <p class="text-body-l">{lead}</p>
      </div>
      <LocalPreviewNotice i18n={i18n} code={localCode} />
      {info && <Notice tone="success">{info}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {step === 'form' && mode === 'sign-up' && (
        <Field id="auth-name" icon="person-outline-rounded" label={t('auth.name')} value={name} onInput={setName} autoComplete="name" required maxLength={120} />
      )}
      {step === 'form' && (
        <Field id="auth-email" icon="mail-outline-rounded" label={t('auth.email')} value={email} onInput={setEmail} type="email" autoComplete="email" required maxLength={254} />
      )}
      {step === 'form' && mode !== 'reset' && (
        <PasswordField
          i18n={i18n}
          id="auth-password"
          icon="lock-outline-rounded"
          label={t('auth.password')}
          value={password}
          onInput={setPassword}
          autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'}
          minLength={mode === 'sign-up' ? 12 : undefined}
          hint={mode === 'sign-up' ? t('auth.passwordHint') : undefined}
          required
        />
      )}
      {step !== 'form' && (
        <Field
          id="auth-code"
          icon="check-circle-rounded"
          label={t('auth.code')}
          value={code}
          onInput={setCode}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={8}
          required
        />
      )}
      {step === 'reset-code' && (
        <PasswordField
          i18n={i18n}
          id="auth-new-password"
          icon="lock-outline-rounded"
          label={t('auth.newPassword')}
          value={password}
          onInput={setPassword}
          autoComplete="new-password"
          minLength={12}
          hint={t('auth.passwordHint')}
          required
        />
      )}

      <Button type="submit" variant="inverse" busy={busy} class="h-14 w-full text-title-m">
        {submitLabel}
      </Button>

      {step === 'confirm' && (
        <Button type="button" variant="text" onClick={() => run(async () => (await api.resendCode(email.trim()), setInfo(t('auth.resent'))))}>
          {t('auth.resend')}
        </Button>
      )}

      {step === 'form' && (
        <div class="flex flex-col gap-3 border-t border-outline-variant pt-5 text-body-m">
          {mode === 'sign-in' && (
            <>
              <a class="w-fit text-primary hover:underline" href={keepNext(href('/account/reset-password/'))}>
                {t('auth.forgot')}
              </a>
              <p>
                {t('auth.noAccount')}{' '}
                <a class="font-medium text-primary hover:underline" href={keepNext(href('/account/sign-up/'))}>
                  {t('auth.signUp')}
                </a>
              </p>
            </>
          )}
          {mode !== 'sign-in' && (
            <p>
              {t('auth.haveAccount')}{' '}
              <a class="font-medium text-primary hover:underline" href={keepNext(href('/account/sign-in/'))}>
                {t('auth.signIn')}
              </a>
            </p>
          )}
        </div>
      )}
    </form>
  );
}
