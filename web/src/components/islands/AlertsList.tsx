// The alerts asked for in this browser, on the favourites page: what each one
// waits for, where the message goes, and stopping it.
import { useStore } from '@nanostores/preact';
import { useEffect, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { maskPhone, priceToTell } from '@/lib/alerts';
import type { I18n } from '@/lib/i18n';
import { channelById } from '@/lib/messages';
import { $alerts, forgetAlert, refreshAlerts, type KeptAlert } from '@/stores/alerts';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';
import { LoadingIndicator, Notice } from './ui';

function AlertCard({ alert, index, i18n, onError }: { alert: KeptAlert; index: number; i18n: I18n; onError: (key: string) => void }) {
  const { t, l, has, href, price } = i18n;
  const [busy, setBusy] = useState(false);
  const size = alert.size && (has(`size.${alert.size}`) ? t(`size.${alert.size}`) : alert.size);
  const [color, picked] = alert.variant?.split('|') ?? [];
  const stop = async () => {
    setBusy(true);
    haptic(8);
    await forgetAlert(alert).catch((e: unknown) => (onError(e instanceof AccountError ? e.key : 'auth.error.generic'), setBusy(false)));
  };
  return (
    <li class="relative flex animate-rise-in items-center gap-4 rounded-[1.5rem] border border-outline-variant/60 p-3.5 transition-colors duration-(--duration-effects) focus-within:border-outline hover:border-outline" style={{ animationDelay: `${Math.min(index, 8) * 45}ms` }}>
      <span class="relative shrink-0">
        <img src={alert.image} alt="" width={64} height={80} loading="lazy" class="h-20 w-16 rounded-t-full rounded-b-lg object-cover" />
        <span class="absolute -right-2 -bottom-1.5 grid size-8 place-items-center rounded-full bg-brand text-on-night ring-3 ring-surface">
          <SvgIcon name={alert.kind === 'back' ? 'notifications-active-rounded' : 'trending-down-rounded'} class={`size-4.5 ${alert.kind === 'back' ? 'lux-bell' : ''}`} />
        </span>
      </span>
      <span class="flex min-w-0 flex-1 flex-col gap-0.5 pl-1">
        {/* The whole card leads to the product; the button lies over it. */}
        <a href={`${href(alert.path)}${color ? `?color=${encodeURIComponent(color)}&size=${encodeURIComponent(picked!)}` : ''}`} class="line-clamp-2 text-title-m leading-snug font-medium after:absolute after:inset-0 after:rounded-[1.5rem]">
          {l(alert.name)}
        </a>
        <span class="text-body-m">
          {alert.kind === 'back' ? t('alert.card.back', { variant: [alert.colorLabel && l(alert.colorLabel), size].filter(Boolean).join(' · ') }) : t('alert.card.price', { price: price(priceToTell(alert.price! / 100)) })}
        </span>
        <span class="text-body-s text-on-surface-variant tabular-nums">{t('updates.on', { channel: l(channelById(alert.channel)?.label ?? alert.channel), phone: maskPhone(alert.phone) })}</span>
      </span>
      <button type="button" data-ripple disabled={busy} aria-label={t('alert.stopOf', { name: l(alert.name) })} data-tooltip={t('alert.stop')} onClick={() => void stop()} class="state-layer press-morph relative grid size-11 shrink-0 place-items-center rounded-full border border-outline-variant text-on-surface-variant">
        {busy ? <LoadingIndicator class="size-6" /> : <SvgIcon name="notifications-off-outline-rounded" class="size-5" />}
      </button>
    </li>
  );
}

export default function AlertsList({ i18n }: { i18n: I18n }) {
  const { t } = i18n;
  const alerts = useStore($alerts);
  const [error, setError] = useState('');
  useEffect(() => void refreshAlerts(), []);
  return (
    <section aria-labelledby="alerts-title" class="flex flex-col gap-4">
      <header class="flex flex-col gap-1">
        <h2 id="alerts-title" class="font-display text-headline-m leading-tight">
          {t('alert.list.title')}
        </h2>
        {alerts.length > 0 && <p class="text-body-m text-on-surface-variant">{t('alert.list.lead')}</p>}
      </header>
      {error && <Notice tone="error">{t(error)}</Notice>}
      {alerts.length > 0 ? (
        <ul class="grid grid-cols-[minmax(0,1fr)] gap-3 md:grid-cols-2 xl:grid-cols-3">
          {alerts.map((a, i) => (
            <AlertCard key={`${a.product} ${a.id}`} alert={a} index={i} i18n={i18n} onError={setError} />
          ))}
        </ul>
      ) : (
        <div class="flex animate-rise-in flex-col gap-5 rounded-[1.5rem] border border-dashed border-outline-variant p-5 sm:flex-row sm:items-center sm:p-6">
          <span class="relative isolate grid size-16 shrink-0 place-items-center rounded-full bg-surface-container text-brand">
            <span aria-hidden="true" class="lux-chime rounded-full!" />
            <SvgIcon name="notifications-outline-rounded" class="lux-bell size-8" />
          </span>
          <div class="flex flex-col gap-1">
            <p class="text-title-m font-medium">{t('alert.empty.title')}</p>
            <p class="max-w-prose text-body-m text-on-surface-variant">{t('alert.empty.text')}</p>
          </div>
        </div>
      )}
    </section>
  );
}
