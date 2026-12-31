import { useEffect, useRef, useState } from 'preact/hooks';
import { accountBackend, AccountError, type AccountBackend } from '@/lib/account';
import { backend, backendMode } from '@/lib/backend';
import { consoleBackend, type StaffAccounts } from '@/lib/console';
import { pageCountry, setCountry } from '@/lib/market';
import { createI18n } from '@/lib/i18n';
import { guestRule } from '@/lib/payments';
import type { SocialProvider } from '@/lib/social-sign-in';
import { PhotoPicker } from './avatar';
import { CountryPicker, countryHint } from './country-picker';
import { CodeField, LoadingIndicator, PasswordRules, haptic, passwordStrong } from './fields';
import { SvgIcon } from './SvgIcon';
import { TwoStep } from './TwoStep';
import { Button, Field, LocalPreviewNotice, Notice, PasswordField, Spinner, nextPath } from './ui';

type Mode = 'sign-in' | 'sign-up' | 'reset';
type Step = 'form' | 'password' | 'confirm' | 'totp' | 'reset-code' | 'photo' | 'new-password' | 'two-step';
type Key = 'name' | 'email' | 'password' | 'confirm' | 'code';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Shoppers and staff sign in the same way; the rest belongs to one of them. */
type Api = Pick<StaffAccounts, 'signIn' | 'confirmTotp' | 'requestReset' | 'confirmReset'> & Partial<Omit<AccountBackend, keyof StaffAccounts>> & { staff?: StaffAccounts };
/** Where to go after a social sign-in, kept across the trip to the provider. */
const NEXT_KEY = 'shop:auth-next';

/**
 * Sign in, create an account, or reset a password: one island, three pages,
 * and the same for the people who run the shop (`staff`), who are invited
 * instead of signing up, and may have to set up a second step.
 *
 * Validation follows "reward early, punish late": a field's error appears once
 * you leave it (or press the button), and clears the moment the value is
 * right. A failed submit shakes the first field to fix, focuses it and taps
 * the phone; success turns the button into a check before moving on.
 */
export default function AuthForms({
  locale,
  mode,
  staff = false,
  localCode,
  providers: allProviders = [],
}: {
  locale: string;
  mode: Mode;
  /** For the accounts of the people who run the shop. */
  staff?: boolean;
  localCode: string;
  /** Social sign-in buttons, with logos built by the page. */
  providers?: SocialProvider[];
}) {
  const i18n = createI18n(locale);
  const { t, href } = i18n;
  const [api, setApi] = useState<Api | null | undefined>(undefined);
  const [setup, setSetup] = useState<{ secret: string; uri: string }>();
  const home = href(staff ? '/admin/' : '/account/');
  const page = (name: string) => href(`${staff ? '/admin' : '/account'}/${name}`);
  const [step, setStep] = useState<Step>('form');
  const [values, setValues] = useState<Record<Key, string>>({ name: '', email: '', password: '', confirm: '', code: '' });
  const [touched, setTouched] = useState<Partial<Record<Key, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [shake, setShake] = useState<Record<Key, number>>({ name: 0, email: 0, password: 0, confirm: 0, code: 0 });
  const [socialBusy, setSocialBusy] = useState('');
  const [photo, setPhoto] = useState('');
  // Detected from the time zone and languages before first paint; the shopper can change it.
  const [country, setCountryValue] = useState(pageCountry);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [pwFocus, setPwFocus] = useState(false);
  const refs = {
    name: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
    confirm: useRef<HTMLInputElement>(null),
  };
  // Live builds offer only the providers the user pool has; the local stand-in offers all.
  const providers = allProviders.filter((p) => backendMode === 'local' || (backend.authDomain && backend.authProviders.includes(p.id)));

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('confirmed')) setInfo(t('auth.confirmed'));
    if (params.get('reset')) setInfo(t('auth.resetDone'));
    // The provider sent them back with an error (cancelled, or the account was refused).
    if (params.get('error')) setError(t('auth.error.social'));
    if (staff)
      return void consoleBackend()
        .then(async (b) => {
          const me = mode === 'sign-in' ? await b?.accounts.me() : undefined;
          if (me && !me.twoStep) return location.replace(nextPath(home));
          setApi(b && { ...b.accounts, staff: b.accounts });
          if (b && me) await askTwoStep(b.accounts);
        })
        .catch((e) => (setApi(null), setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'))));
    accountBackend().then(async (b) => {
      // Already signed in, or just back from a provider: carry on to where they were going.
      if (b && mode !== 'reset' && (await b.current())) {
        const stored = sessionStorage.getItem(NEXT_KEY);
        sessionStorage.removeItem(NEXT_KEY);
        location.replace(stored ?? nextPath(home));
        return;
      }
      setApi(b);
    });
  }, []);

  const toStep = (next: Step) => {
    setStep(next);
    setSubmitted(false);
    setTouched({});
    setValues((s) => ({ ...s, code: '', ...(next === 'reset-code' || next === 'new-password' ? { password: '', confirm: '' } : {}) }));
  };
  const askTwoStep = async (accounts: StaffAccounts) => {
    setSetup(await accounts.startTwoStep());
    toStep('two-step');
  };

  if (api === undefined) return <Spinner label={t('common.loading')} />;
  if (api === null) return <Notice>{t('auth.unavailable')}</Notice>;

  const newPassword = (mode === 'sign-up' && step === 'password') || step === 'reset-code' || step === 'new-password';
  const fields: Key[] =
    step === 'form'
      ? mode === 'sign-up'
        ? ['name', 'email']
        : mode === 'sign-in'
          ? ['email', 'password']
          : ['email']
      : step === 'reset-code' || step === 'password' || step === 'new-password'
        ? [...(step === 'reset-code' ? (['code'] as const) : []), 'password', 'confirm']
        : step === 'photo'
          ? []
          : ['code'];

  const problems: Partial<Record<Key, string>> = {};
  if (fields.includes('name') && !values.name.trim()) problems.name = t('auth.error.nameRequired');
  if (fields.includes('email'))
    problems.email = !values.email.trim() ? t('auth.error.emailRequired') : EMAIL.test(values.email.trim()) ? undefined : t('auth.error.emailFormat');
  if (fields.includes('password'))
    problems.password = !values.password ? t('auth.error.passwordRequired') : newPassword && !passwordStrong(values.password) ? t('auth.error.passwordWeak') : undefined;
  if (fields.includes('confirm'))
    problems.confirm = !values.confirm ? t('auth.error.confirmRequired') : values.confirm !== values.password ? t('auth.error.passwordMismatch') : undefined;
  if (fields.includes('code') && values.code.length < 6) problems.code = t('auth.error.codeIncomplete');
  // A mismatch also shows as soon as the second password is as long as the first.
  const early = (k: Key) => k === 'confirm' && values.confirm.length >= values.password.length && values.confirm !== '';
  const shown = (k: Key) => (touched[k] || submitted || early(k) ? problems[k] : undefined);

  const set = (k: Key) => (v: string) => {
    setValues((s) => ({ ...s, [k]: v }));
    if (error) setError('');
  };
  const blur = (k: Key) => () => setTouched((s) => ({ ...s, [k]: true }));

  const keepNext = (path: string) => {
    const next = new URLSearchParams(location.search).get('next');
    return next ? `${path}${path.includes('?') ? '&' : '?'}next=${encodeURIComponent(next)}` : path;
  };
  const go = (url: string) => {
    setDone(true);
    haptic([8, 30, 8]);
    window.setTimeout(() => location.assign(url), 450);
  };

  /** Signed in: on to where they were going, unless their role needs a second step first. */
  const arrive = async () => {
    const me = await api.staff?.me();
    if (me?.twoStep) await askTwoStep(api.staff!);
    else go(nextPath(home));
  };

  const submit = async (override?: Partial<Record<Key, string>>) => {
    const v = { ...values, ...override };
    setSubmitted(true);
    const first = fields.find((k) => (override?.[k] !== undefined ? false : problems[k]));
    if (first) {
      setShake((s) => ({ ...s, [first]: s[first] + 1 }));
      if (first !== 'code') refs[first].current?.focus();
      haptic([14, 50, 14]);
      return;
    }
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const email = v.email.trim();
      if (mode === 'sign-in' && step === 'form') {
        const r = await api.signIn(email, v.password);
        if (r.done) await arrive();
        else toStep(r.next === 'confirm-sign-up' ? 'confirm' : r.next);
      } else if (step === 'totp') {
        const r = await api.confirmTotp(v.code);
        if (r.done) await arrive();
      } else if (step === 'new-password') {
        const r = await api.staff!.newPassword(v.password);
        if (r.done) await arrive();
        else toStep(r.next === 'confirm-sign-up' ? 'confirm' : r.next);
      } else if (step === 'two-step') {
        await api.staff!.finishTwoStep(v.code);
        return go(nextPath(home));
      } else if (mode === 'sign-up' && step === 'form') {
        // Details first; the password gets its own screen.
        setBusy(false);
        toStep('password');
        return;
      } else if (mode === 'sign-up' && step === 'password') {
        await api.signUp!(email, v.password, v.name.trim(), country);
        setCountry(country, false);
        toStep('confirm');
      } else if (step === 'confirm') {
        await api.confirmSignUp!(email, v.code);
        // New accounts sign straight in and finish with an optional photo, on its own screen.
        if (mode === 'sign-up' && api.setPicture && v.password) {
          const signedIn = await api.signIn(email, v.password).catch(() => null);
          if (signedIn?.done) {
            setBusy(false);
            toStep('photo');
            return;
          }
        }
        return go(keepNext(page('sign-in/?confirmed=1')));
      } else if (step === 'photo') {
        if (photo) await api.setPicture!(photo);
        return go(nextPath(home));
      } else if (mode === 'reset' && step === 'form') {
        await api.requestReset(email);
        toStep('reset-code');
      } else if (step === 'reset-code') {
        await api.confirmReset(email, v.code, v.password);
        return go(keepNext(page('sign-in/?reset=1')));
      }
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      haptic([14, 50, 14]);
      // A wrong code clears the boxes and shakes them; anything else shakes the first field.
      const target: Key = fields.includes('code') ? 'code' : fields[fields.length - 1]!;
      if (target === 'code') setValues((s) => ({ ...s, code: '' }));
      setShake((s) => ({ ...s, [target]: s[target] + 1 }));
    }
    setBusy(false);
  };

  const social = async (p: SocialProvider) => {
    if (socialBusy || busy) return;
    setSocialBusy(p.id);
    setError('');
    haptic(8);
    const next = new URLSearchParams(location.search).get('next');
    if (next) sessionStorage.setItem(NEXT_KEY, nextPath(home));
    try {
      const r = await api.signInWith!(p);
      if (r.done) {
        sessionStorage.removeItem(NEXT_KEY);
        return go(nextPath(home));
      }
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'auth.error.social'));
      haptic([14, 50, 14]);
    }
    setSocialBusy('');
  };

  // [eyebrow, title, lead] for each step.
  const verify = t('auth.eyebrow.verify');
  const titles: Record<Step, [string, string, string]> = {
    form:
      mode === 'sign-in'
        ? staff
          ? [t('staffSignIn.eyebrow'), t('staffSignIn.title'), t('staffSignIn.lead')]
          : [t('auth.eyebrow.member'), t('auth.signInTitle'), t('auth.signInLead')]
        : mode === 'sign-up'
          ? [t('auth.eyebrow.join'), t('auth.signUpTitle'), t('auth.signUpLead')]
          : [t('auth.eyebrow.account'), t('auth.resetTitle'), t('auth.resetLead')],
    password: [verify, t('auth.passwordTitle'), t('auth.passwordLead')],
    confirm: [verify, t('auth.confirmTitle'), t('auth.codeSent', { email: values.email.trim() })],
    'reset-code': [verify, t('auth.resetTitle'), t('auth.codeSent', { email: values.email.trim() })],
    'new-password': [t('staffSignIn.first'), t('auth.passwordTitle'), t('staffSignIn.passwordLead')],
    'two-step': [verify, t('twoStep.title'), t('twoStep.lead')],
    totp: [verify, t('auth.totpTitle'), t('auth.totpLead')],
    photo: [t('auth.eyebrow.final'), t('auth.photoTitle'), t('auth.photoLead')],
  };
  // Account creation is a short journey: details, password, email code, photo.
  const journey: Step[] = mode === 'sign-up' ? ['form', 'password', 'confirm', ...(api.setPicture ? (['photo'] as Step[]) : [])] : [];
  const stage = journey.indexOf(step);
  if (stage >= 0) titles[step][0] = t('auth.stepOf', { n: stage + 1, total: journey.length });
  const [eyebrow, title, lead] = titles[step];
  const offerSocial = step === 'form' && mode !== 'reset' && providers.length > 0;
  const submitLabel =
    step === 'form'
      ? mode === 'sign-in'
        ? t('auth.signIn')
        : mode === 'sign-up'
          ? t('common.continue')
          : t('auth.sendCode')
      : step === 'password'
        ? t('auth.signUp')
      : step === 'reset-code' || step === 'new-password'
        ? t('auth.setPassword')
        : step === 'photo'
          ? t('auth.photoSave')
          : t('auth.confirm');
  const passwordProps = {
    label: step === 'reset-code' || step === 'new-password' ? t('auth.newPassword') : t('auth.password'),
    value: values.password,
    onInput: set('password'),
    showLabel: t('auth.showPassword'),
    hideLabel: t('auth.hidePassword'),
    capsLabel: t('auth.capsLock'),
    icon: 'lock-outline-rounded' as const,
    autoComplete: newPassword ? 'new-password' : 'current-password',
    error: shown('password'),
    shake: shake.password,
    inputRef: refs.password,
    required: true,
  };

  return (
    <form
      data-auth-flow
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      class="flex flex-col gap-4"
      noValidate
    >
      {/* Each step rises in when it replaces the last. */}
      <div key={step} class="flex animate-rise-in flex-col gap-1.5">
        {step !== 'form' && step !== 'photo' && step !== 'two-step' && (
          <button
            type="button"
            data-ripple
            onClick={() => toStep('form')}
            class="state-layer press-morph -ml-2 inline-flex h-9 w-fit items-center gap-1 pr-3 pl-2 text-label-l font-medium text-on-surface-variant"
          >
            <SvgIcon name="arrow-back-rounded" class="size-5" />
            {t('common.back')}
          </button>
        )}
        {stage >= 0 && (
          <ol class="mb-2 flex gap-1.5" aria-hidden="true">
            {journey.map((s, i) => (
              <li key={s} class="h-1 flex-1 overflow-hidden rounded-full bg-outline-variant/60">
                {i <= stage && <span class="lux-step block h-full rounded-full bg-on-surface" style={{ animationDelay: i === stage ? '150ms' : '0ms' }} />}
              </li>
            ))}
          </ol>
        )}
        {/* Editorial heading: a hairline eyebrow, the title in the display serif, a quiet lead. */}
        <span class="flex items-center gap-3 text-label-m tracking-[0.3em] text-on-surface-variant uppercase">
          <span aria-hidden="true" class="h-px w-8 bg-current opacity-50" />
          {eyebrow}
        </span>
        <h1 class="font-display text-display-m font-[450] tracking-[-0.01em] text-balance">{title}</h1>
        <p class="max-w-[48ch] text-body-m text-on-surface-variant">{lead}</p>
      </div>

      {offerSocial && (
        <div class="flex animate-rise-in flex-col gap-4">
          <div class="grid grid-cols-3 gap-2">
            {providers.map((p) => (
              <button
                key={p.id}
                type="button"
                data-ripple
                onClick={() => void social(p)}
                disabled={socialBusy !== '' && socialBusy !== p.id}
                aria-label={t('auth.continueWith', { provider: p.label })}
                aria-busy={socialBusy === p.id}
                class="state-layer press-morph inline-flex h-12 items-center justify-center gap-2 border border-outline-variant text-label-l font-medium text-on-surface transition-[border-color,opacity] duration-(--duration-effects) hover:border-outline disabled:opacity-40"
              >
                {socialBusy === p.id ? (
                  <LoadingIndicator class="size-5 text-on-surface" />
                ) : (
                  <span class="grid animate-pop-in" dangerouslySetInnerHTML={{ __html: p.svg }} />
                )}
                <span class="max-sm:sr-only">{p.label}</span>
              </button>
            ))}
          </div>
          <span class="flex items-center gap-4 text-label-m tracking-[0.24em] text-on-surface-variant uppercase">
            <span aria-hidden="true" class="h-px flex-1 bg-outline-variant" />
            {t('auth.orEmail')}
            <span aria-hidden="true" class="h-px flex-1 bg-outline-variant" />
          </span>
        </div>
      )}

      <LocalPreviewNotice i18n={i18n} code={localCode} />
      {info && <Notice tone="success">{info}</Notice>}
      {error && (
        <Notice tone="error">
          {error}
          {mode === 'sign-up' && error === t('auth.error.exists') && (
            <>
              {' '}
              <a href={keepNext(page('sign-in/'))} class="font-medium whitespace-nowrap underline underline-offset-4">
                {t('auth.signIn')}
              </a>
            </>
          )}
        </Notice>
      )}

      <div key={`${step}-fields`} class="flex animate-rise-in flex-col gap-4">
        {step === 'two-step' && setup && <TwoStep {...setup} i18n={i18n} />}
        {step === 'photo' && (
          <div class="py-2">
            <PhotoPicker picture={photo || undefined} name={values.name} email={values.email} onPick={setPhoto} t={t} />
          </div>
        )}
        {fields.includes('name') && (
          <Field
            label={t('auth.name')}
            icon="person-outline-rounded"
            value={values.name}
            onInput={set('name')}
            onBlur={blur('name')}
            error={shown('name')}
            valid={touched.name && !problems.name}
            shake={shake.name}
            inputRef={refs.name}
            autoComplete="name"
            maxLength={120}
            required
          />
        )}
        {fields.includes('email') && (
          <Field
            label={t('auth.email')}
            icon="mail-outline-rounded"
            type="email"
            inputMode="email"
            value={values.email}
            onInput={set('email')}
            onBlur={blur('email')}
            error={shown('email')}
            valid={touched.email && !problems.email}
            shake={shake.email}
            inputRef={refs.email}
            autoComplete="email"
            maxLength={254}
            required
          />
        )}
        {mode === 'sign-up' && step === 'form' && (
          <CountryPicker
            i18n={i18n}
            label={t('account.country')}
            value={country}
            onChange={setCountryValue}
            hint={countryHint(i18n, country, true)}
          />
        )}
        {fields.includes('code') && (
          <CodeField
            label={t('auth.code')}
            value={values.code}
            onInput={set('code')}
            onComplete={(code) => !busy && void submit({ code })}
            error={shown('code')}
            shake={shake.code}
            sent={step !== 'two-step'}
          />
        )}
        {fields.includes('password') && (
          <div
            class="flex flex-col gap-2"
            onFocusCapture={() => setPwFocus(true)}
            onBlurCapture={() => {
              setPwFocus(false);
              blur('password')();
            }}
          >
            <PasswordField {...passwordProps} />
            {newPassword && <PasswordRules value={values.password} open={pwFocus || values.password !== ''} t={t} />}
          </div>
        )}
        {fields.includes('confirm') && (
          <PasswordField
            {...passwordProps}
            label={t('auth.confirmPassword')}
            value={values.confirm}
            onInput={set('confirm')}
            onBlur={blur('confirm')}
            autoComplete="new-password"
            error={shown('confirm')}
            valid={values.confirm !== '' && !problems.confirm}
            shake={shake.confirm}
            inputRef={refs.confirm}
          />
        )}
        {mode === 'sign-in' && step === 'form' && (
          <a
            class="-mt-1 w-fit self-end px-1 text-body-s text-on-surface-variant underline decoration-outline-variant underline-offset-4 transition-colors duration-(--duration-effects) hover:text-on-surface hover:decoration-on-surface"
            href={keepNext(page('reset-password/'))}
          >
            {t('auth.forgot')}
          </a>
        )}
      </div>

      <Button
        type="submit"
        variant="inverse"
        busy={busy}
        done={done}
        disabled={step === 'photo' && !photo}
        class="h-14 w-full text-label-l font-medium tracking-[0.22em] uppercase"
      >
        {submitLabel}
      </Button>

      {step === 'photo' && (
        <Button type="button" variant="text" class="text-on-surface-variant" disabled={busy || done} onClick={() => go(nextPath(home))}>
          {t('auth.photoSkip')}
        </Button>
      )}

      {(step === 'confirm' || step === 'reset-code') && (
        <Button
          type="button"
          variant="text"
          onClick={async () => {
            try {
              if (step === 'confirm') await api.resendCode!(values.email.trim());
              else await api.requestReset(values.email.trim());
              setInfo(t('auth.resent'));
              haptic(8);
            } catch (e) {
              setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
            }
          }}
        >
          {t('auth.resend')}
        </Button>
      )}

      {step === 'form' && staff && mode === 'sign-in' && <p class="text-center text-body-m text-on-surface-variant">{t('staffSignIn.none')}</p>}
      {step === 'form' && !(staff && mode === 'sign-in') && (
        <p class="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-body-m text-on-surface-variant">
          {mode === 'sign-in' ? t('auth.noAccount') : t('auth.haveAccount')}
          <a
            class="group inline-flex items-center gap-1.5 text-label-l font-medium tracking-[0.16em] text-on-surface uppercase underline decoration-outline underline-offset-[6px] transition-[text-decoration-color] duration-(--duration-effects) hover:decoration-on-surface"
            href={keepNext(page(mode === 'sign-in' ? 'sign-up/' : 'sign-in/'))}
          >
            {mode === 'sign-in' ? t('auth.signUp') : t('auth.signIn')}
            <SvgIcon name="arrow-forward-rounded" class="size-4 transition-transform duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) group-hover:translate-x-1" />
          </a>
        </p>
      )}
      {step === 'form' && mode === 'sign-in' && !staff && guestRule !== 'account' && (
        <p class="flex flex-wrap items-center justify-center gap-x-2 text-body-m text-on-surface-variant">
          {t('track.ask')}
          <a href={href('/track/')} class="font-medium text-on-surface underline decoration-outline underline-offset-4 transition-[text-decoration-color] duration-(--duration-effects) hover:decoration-on-surface">
            {t('track.link')}
          </a>
        </p>
      )}
    </form>
  );
}
