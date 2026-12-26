// Messages about an order: where to send them, asked at checkout, and the card
// on the order's page that shows, changes or stops them. Nobody is signed up
// without picking a channel, and the shop is named where they do (WhatsApp
// requires both).
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { AccountError, type AccountBackend, type Order } from '@/lib/account';
import { parsePhone } from '@/lib/address';
import type { I18n } from '@/lib/i18n';
import { channelById, messageChannels, type Updates } from '@/lib/messages';
import { shop } from '@/lib/shop';
import { statusById } from '@/lib/site-data';
import { phoneError, phoneExample } from './address-form';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';
import { Button, Field, Notice, Reveal, Segments } from './ui';

const NONE = 'none';

/** The choice while it is made; `channel` is empty for no messages. */
export type UpdatesDraft = { channel: string; phone: string };

/** The choice ready to send, null for no messages, or false when the number is not one. */
export function readUpdates({ channel, phone }: UpdatesDraft, country: string): Updates | null | false {
  if (!channel) return null;
  const number = parsePhone(phone, country);
  return number ? { channel, phone: number } : false;
}

/** `country` is where the order goes: a number written the local way belongs to it. */
export function UpdatesFields({ i18n, value, onChange, country, shake = 0, always = false, consent, children }: {
  i18n: I18n;
  value: UpdatesDraft;
  /** Gets only what changed. */
  onChange: (change: Partial<UpdatesDraft>) => void;
  country: string;
  /** Change this number to show what is missing. */
  shake?: number;
  /** One of the channels has to be picked: there is no message to do without. */
  always?: boolean;
  /** What they agree to; the order's own words otherwise. Gets the channel's name. */
  consent?: (channel: string) => string;
  /** What it is about, beside the choice where there is room. */
  children?: ComponentChildren;
}) {
  const { t, l } = i18n;
  const [left, setLeft] = useState(false);
  const channel = channelById(value.channel);
  const valid = parsePhone(value.phone, country) !== null;
  const example = phoneExample(country);
  return (
    <div class="flex flex-col">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        {children && <div class="flex min-w-0 flex-col gap-0.5">{children}</div>}
        <Segments
          value={value.channel || NONE}
          label={t('updates.title')}
          options={[...(always ? [] : [{ id: NONE, label: t('updates.none') }]), ...messageChannels(always ? 'alerts' : undefined).map((c) => ({ id: c.id, label: l(c.label) }))]}
          onChange={(id) => onChange({ channel: id === NONE ? '' : id })}
        />
      </div>
      <Reveal open={!!channel}>
        <div class="flex flex-col gap-2 pt-4">
          <Field
            id="updates-phone"
            label={t('updates.phone')}
            value={value.phone}
            onInput={(phone) => onChange({ phone })}
            onBlur={() => setLeft(true)}
            type="tel"
            autoComplete="tel"
            maxLength={30}
            valid={valid}
            error={(left || shake > 0) && !valid ? phoneError(country, i18n) : undefined}
            hint={example && !value.phone ? t('updates.phoneHint', { example }) : undefined}
            shake={shake}
          />
          <p class="px-1 text-body-s text-on-surface-variant">{channel && (consent?.(l(channel.label)) ?? t('updates.consent', { shop: shop.name, channel: l(channel.label) }))}</p>
        </div>
      </Reveal>
    </div>
  );
}

export function UpdatesCard({ order, api, i18n, icons, onOrder }: {
  order: Order;
  api: AccountBackend;
  i18n: I18n;
  /** Paths for the icons named in messages.json. */
  icons: Record<string, string>;
  onOrder: (order: Order) => void;
}) {
  const { t, l } = i18n;
  const country = order.shipping!.address.country;
  const saved = order.updates;
  const start = (): UpdatesDraft => ({ channel: saved?.channel ?? '', phone: saved?.phone ?? order.shipping!.address.phone ?? '' });
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(start);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Nothing more will be said about an order that arrived or was cancelled.
  const step = statusById(order.status)?.step ?? 0;
  if (!messageChannels().length || step < 0 || order.status === 'DELIVERED') return null;
  const channel = channelById(saved?.channel);

  const fail = () => {
    setShake((n) => n + 1);
    haptic([30, 40, 30]);
  };
  const save = async (e: Event) => {
    e.preventDefault();
    const wanted = readUpdates(draft, country);
    if (wanted === false) return fail();
    setBusy(true);
    setError('');
    try {
      onOrder(await api.setUpdates(order.orderId, wanted));
      setOpen(false);
      haptic([10, 40, 10]);
    } catch (err) {
      setError(t(err instanceof AccountError ? err.key : 'auth.error.generic'));
      haptic([30, 40, 30]);
    }
    setBusy(false);
  };

  return (
    <section aria-labelledby="updates-title" class="flex animate-rise-in flex-col rounded-[1.5rem] border border-outline-variant/60 p-4 [animation-delay:230ms] sm:p-5 print:hidden">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex min-w-0 flex-1 basis-56 items-center gap-3">
          <span class={`grid size-10 shrink-0 place-items-center rounded-full ${channel ? 'bg-inverse-surface text-inverse-on-surface' : 'bg-surface-container text-on-surface-variant'}`}>
            <SvgIcon name="chat-outline-rounded" body={channel && icons[channel.icon]} class="size-5" />
          </span>
          <div class="flex min-w-0 flex-col gap-0.5">
            <h2 id="updates-title" class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">
              {t('updates.title')}
            </h2>
            <p class="text-body-l" aria-live="polite">
              {channel ? t('updates.on', { channel: l(channel.label), phone: saved!.phone }) : t('updates.lead')}
            </p>
          </div>
        </div>
        {!open && (
          <button
            type="button"
            data-ripple
            aria-expanded={open}
            onClick={() => (setDraft({ ...start(), ...(saved ? {} : { channel: messageChannels()[0]!.id }) }), setShake(0), setError(''), setOpen(true))}
            class="state-layer press-morph inline-flex h-10 shrink-0 items-center rounded-full border border-outline-variant px-4 text-label-l font-medium"
          >
            {t(channel ? 'common.edit' : 'updates.turnOn')}
          </button>
        )}
      </div>
      <Reveal open={open}>
        <form onSubmit={save} noValidate class="flex flex-col gap-4 pt-4">
          <UpdatesFields i18n={i18n} value={draft} onChange={(change) => (setDraft((d) => ({ ...d, ...change })), setError(''))} country={country} shake={shake} />
          {error && <Notice tone="error">{error}</Notice>}
          <div class="flex justify-end gap-2">
            <Button type="button" variant="text" onClick={() => setOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" variant="inverse" busy={busy}>
              {t('common.save')}
            </Button>
          </div>
        </form>
      </Reveal>
    </section>
  );
}
