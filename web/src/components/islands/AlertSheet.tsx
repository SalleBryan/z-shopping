// Asking to be told when a sold-out size is back, or when a price went down
// (src/lib/alerts.ts): where to write to, and what happens then. Opened from a
// product and from the favourites, and loaded only then. Once asked, the same
// panel shows the alert and stops it.
import { useStore } from '@nanostores/preact';
import { useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { alertChannels, askAlert, keptDays, leastDrop, maskPhone, perPiece, priceToTell, type AlertKind } from '@/lib/alerts';
import type { I18n, Localized } from '@/lib/i18n';
import { variantKey, type Availability } from '@/lib/inventory';
import { pageCountry } from '@/lib/market';
import { channelById } from '@/lib/messages';
import { shop } from '@/lib/shop';
import { $alerts, alertFor, forgetAlert, keepAlert } from '@/stores/alerts';
import { $offers } from '@/stores/offers';
import { haptic } from './fields';
import { Sheet } from './sheet';
import { SvgIcon } from './SvgIcon';
import { Button, Notice } from './ui';
import { readUpdates, UpdatesFields, type UpdatesDraft } from './Updates';

export interface AlertAbout {
  id: string;
  name: Localized;
  brand: string;
  image: string;
  /** Without the language. */
  path: string;
  price: number;
  /** What is sold out, for an alert when it is back. */
  color?: { id: string; label: Localized };
  size?: string;
}

/** The photo in its arch, with a bell that rings beside it. */
function Ringing({ image, on }: { image: string; on: boolean }) {
  return (
    <span class="relative isolate grid h-32 w-24 shrink-0 place-items-center">
      <span aria-hidden="true" class="lux-chime" />
      <span aria-hidden="true" class="lux-chime [animation-delay:0.5s]" />
      <img src={image} alt="" width={96} height={128} class="size-full rounded-t-full rounded-b-lg object-cover shadow-[0_0_0_3px_var(--md-surface),0_0_0_4px_var(--brand)]" />
      <span key={String(on)} class={`absolute -right-3 -bottom-2 grid size-12 animate-pop-in place-items-center rounded-full ring-4 ring-surface-container-low ${on ? 'bg-brand text-on-night' : 'bg-inverse-surface text-inverse-on-surface'}`}>
        <SvgIcon name={on ? 'notifications-active-rounded' : 'notifications-outline-rounded'} class="lux-bell size-6" />
      </span>
    </span>
  );
}

export default function AlertSheet({ kind, about, i18n, onClose, onStock }: {
  kind: AlertKind;
  about: AlertAbout;
  i18n: I18n;
  onClose: () => void;
  /** It turned out not to be sold out. */
  onStock?: (newer: Record<string, Availability>) => void;
}) {
  const { t, l, has, price } = i18n;
  const country = pageCountry();
  const all = useStore($alerts);
  const now = useStore($offers)[about.id]?.price ?? about.price;
  const kept = alertFor(all, about.id, kind, kind === 'back' ? variantKey(about.color!.id, about.size!) : undefined);
  const channels = alertChannels();
  const [draft, setDraft] = useState<UpdatesDraft>(() => {
    const last = all.find((a) => channels.some((c) => c.id === a.channel));
    return { channel: last?.channel ?? channels[0]?.id ?? '', phone: last?.phone ?? '' };
  });
  const [shake, setShake] = useState(0);
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'already'>('ask');
  const [error, setError] = useState('');

  const sizeName = about.size && (has(`size.${about.size}`) ? t(`size.${about.size}`) : about.size);
  const what = kind === 'back' ? [l(about.color!.label), sizeName].join(' · ') : price(now);
  const fail = (e?: unknown) => {
    if (e !== undefined) setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
    setState('ask');
    setShake((n) => n + 1);
    haptic([30, 40, 30]);
  };
  const ask = async () => {
    const where = readUpdates(draft, country);
    if (!where) return fail();
    setState('busy');
    setError('');
    try {
      const alert = await askAlert({ product: about.id, country, locale: i18n.locale, ...where, ...(kind === 'back' ? { kind, color: about.color!.id, size: about.size! } : { kind }) });
      haptic([10, 40, 10]);
      if (!alert) return setState('already');
      setState('done');
      // The tick is seen before the panel turns to what was kept.
      window.setTimeout(() => {
        const { name, brand, image, path, color, size } = about;
        keepAlert({ ...alert, ...where, name, brand, image, path, ...(kind === 'back' ? { colorLabel: color!.label, size } : {}) });
        setState('ask');
      }, 900);
    } catch (e) {
      if (e instanceof AccountError && e.stock) onStock?.(e.stock);
      fail(e);
    }
  };
  const stop = async () => {
    setState('busy');
    setError('');
    try {
      await forgetAlert(kept!);
      setState('ask');
      haptic(8);
    } catch (e) {
      fail(e);
    }
  };

  const channel = channelById(kept?.channel);
  const rules = [
    { icon: 'schedule-outline-rounded', text: t(kind === 'back' ? 'alert.rule.back' : 'alert.rule.price', { count: perPiece, percent: leastDrop, price: price(priceToTell(kept?.price ? kept.price / 100 : now)) }) },
    { icon: 'lock-outline-rounded', text: t('alert.rule.once', { days: keptDays }) },
  ] as const;

  return (
    <Sheet
      titleId="alert-title"
      i18n={i18n}
      onClose={onClose}
      head={
        <h2 id="alert-title" class="min-w-0 font-display text-headline-s leading-tight">
          {t(kept || state === 'already' ? 'alert.on.title' : `alert.${kind}.title`)}
        </h2>
      }
      foot={(close) =>
        kept || state === 'already' ? (
          <div class="flex flex-wrap justify-end gap-2">
            {kept && (
              <Button type="button" variant="text" class="rounded-full" busy={state === 'busy'} onClick={() => void stop()}>
                {t('alert.stop')}
              </Button>
            )}
            <Button type="button" variant="inverse" class="rounded-full max-sm:flex-1" onClick={() => close()}>
              {t('common.close')}
            </Button>
          </div>
        ) : (
          <Button type="submit" form="alert-form" variant="inverse" class="w-full rounded-full" busy={state === 'busy'} done={state === 'done'}>
            <SvgIcon name="notifications-active-outline-rounded" class="size-5" />
            {t('alert.ask')}
          </Button>
        )
      }
    >
      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-5 pt-1 pb-5 md:px-6">
        <div class="lux-banner relative isolate flex shrink-0 items-center gap-7 overflow-clip rounded-[1.25rem] p-5 text-on-surface">
          <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
          <Ringing image={about.image} on={!!kept || state === 'done' || state === 'already'} />
          <div class="flex min-w-0 flex-col gap-1.5">
            <p class="truncate text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{about.brand}</p>
            <p class="font-display text-title-l leading-tight text-balance">{l(about.name)}</p>
            <p class="text-body-l font-medium tabular-nums">{what}</p>
          </div>
        </div>

        {error && <Notice tone="error">{error}</Notice>}
        {kept ? (
          <p class="flex animate-rise-in items-center gap-3.5 rounded-[1.25rem] bg-secondary-container p-4 text-body-l text-on-secondary-container" role="status">
            <SvgIcon name="chat-outline-rounded" class="size-6 shrink-0" />
            {channel && t('alert.on.text', { channel: l(channel.label), phone: maskPhone(kept.phone) })}
          </p>
        ) : state === 'already' ? (
          <Notice tone="success">{t('alert.already')}</Notice>
        ) : (
          <form
            id="alert-form"
            noValidate
            class="rounded-[1.25rem] border border-outline-variant/60 p-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (state === 'ask') void ask();
            }}
          >
            <UpdatesFields i18n={i18n} value={draft} onChange={(change) => (setDraft((d) => ({ ...d, ...change })), setError(''))} country={country} shake={shake} always consent={(channel) => t('alert.consent', { shop: shop.name, channel })}>
              <span class="text-title-m font-medium">{t('alert.where')}</span>
            </UpdatesFields>
          </form>
        )}
        <ul class="flex flex-col gap-2.5">
          {rules.map(({ icon, text }, i) => (
            <li key={icon} class="flex animate-rise-in items-start gap-3.5 rounded-2xl bg-surface-container p-3.5 text-body-m" style={{ animationDelay: `${120 + i * 60}ms` }}>
              <SvgIcon name={icon} class="size-5 shrink-0 text-brand" />
              {text}
            </li>
          ))}
        </ul>
      </div>
    </Sheet>
  );
}
