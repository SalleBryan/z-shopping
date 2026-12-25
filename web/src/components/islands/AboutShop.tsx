// Who the shop is: whether it is open, how to reach it and where to come, who
// sells by law, and what it promises to whoever buys. All of it is what the
// shop published in its settings; what it has not given yet is said, not hidden.
import type { ComponentChildren } from 'preact';
import { addressToCome, contactsOf, mapLink } from '@/lib/about';
import { clockIn, elsewhere, timeName, written } from '@/lib/hours';
import { createI18n } from '@/lib/i18n';
import type { IconName } from '@/lib/icons';
import { paymentMethod, paymentsOffered } from '@/lib/payments';
import { shop } from '@/lib/shop';
import { doorSign, Facade, Lamp, openingNow, openingText, useNow, Week } from './about-visuals';
import { Flag } from './country-picker';
import DeliveryFacts from './DeliveryFacts';
import { SvgIcon } from './SvgIcon';
import { ToolButton } from './ui';

const PILL = 'state-layer press-morph inline-flex h-12 max-w-full items-center gap-2 rounded-full px-5 text-label-l font-medium';

function Card({ icon, title, class: className = '', waiting = false, children }: { icon: IconName; title: string; class?: string; /** The shop has not given it yet. */ waiting?: boolean; children: ComponentChildren }) {
  return (
    <section class={`reveal flex min-w-0 flex-col gap-4 rounded-[1.5rem] border p-5 ${waiting ? 'border-dashed border-outline-variant' : 'border-outline-variant/60 bg-surface-container-low'} ${className}`}>
      <h2 class="flex items-center gap-3 font-display text-headline-s leading-tight text-balance">
        <span class="grid size-10 shrink-0 place-items-center rounded-full bg-sand-raised text-on-sand-raised">
          <SvgIcon name={icon} class="size-5" />
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** Something to read out or paste elsewhere, with a button that copies it. */
function Line({ label, text, copy }: { label: string; text: string[]; copy: { do: string; done: string } }) {
  return (
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <dt class="text-label-m tracking-[0.14em] text-on-surface-variant uppercase">{label}</dt>
        <dd class="text-body-l wrap-anywhere">
          {text.map((x) => (
            <span key={x} class="block">
              {x}
            </span>
          ))}
        </dd>
      </div>
      <span class="shrink-0">
        <ToolButton icon="content-copy-outline-rounded" label={copy.do} doneLabel={copy.done} onClick={() => navigator.clipboard?.writeText(text.join('\n'))} />
      </span>
    </div>
  );
}

const Point = ({ icon, children }: { icon: IconName; children: ComponentChildren }) => (
  <li class="flex items-start gap-3 text-body-m">
    <SvgIcon name={icon} class="mt-0.5 size-5 shrink-0 text-brand" />
    <span class="min-w-0 wrap-anywhere">{children}</span>
  </li>
);

export default function AboutShop({ locale, zone, photos }: { locale: string; /** The time zone the hours are in. */ zone: string; /** For its windows. */ photos: string[] }) {
  const i18n = createI18n(locale);
  const { t, l, intl, country } = i18n;
  const now = useNow();
  const { business: seller, place, hours } = shop;
  const online = place?.visits === 'online';
  const opening = openingNow(hours, zone, now);
  const open = opening && opening.state !== 'closed';
  const contacts = contactsOf(seller);
  const address = addressToCome(place, seller);
  const map = mapLink(place, seller, shop.name);
  const host = new URL(shop.url).host;
  const ways = paymentsOffered();
  const cash = ways.some((m) => !paymentMethod(m.id)?.online);
  const paid = ways.length ? new Intl.ListFormat(intl).format(ways.map((m) => l(paymentMethod(m.id)?.label))) : '';
  const copy = (what: string) => ({ do: t('about.copy', { what }), done: t('admin.copied') });
  const [before, after] = t('about.real.site', { host: '{host}' }).split('{host}');
  const nothing = !seller && !place && !hours;

  return (
    <div class="flex flex-col gap-4 pt-3 sm:pt-4">
      <section class="lux-stats relative isolate grid items-center gap-x-6 gap-y-6 lg:gap-x-10 overflow-clip rounded-[1.75rem] px-5 pt-7 text-on-surface scheme-dark sm:px-8 md:grid-cols-[minmax(0,1fr)_17rem] lg:grid-cols-[minmax(0,1fr)_24rem] md:pt-8 lg:px-12">
        <span aria-hidden="true" class="lux-sheen" />
        <div class="flex min-w-0 flex-col gap-4 md:pb-8">
          <p class="flex animate-rise-in items-center gap-2.5 text-label-m tracking-[0.2em] text-brand uppercase">
            <span class="grid size-5 shrink-0 overflow-hidden rounded-full ring-1 ring-brand/40">
              <Flag code={shop.country} size="size-5" />
            </span>
            {country(shop.country)}
          </p>
          <h1 class="animate-rise-in font-display text-display-s leading-[1.05] text-balance wrap-anywhere sm:text-display-m">{shop.name}</h1>
          <p class="max-w-lg animate-rise-in text-body-l text-pretty text-on-surface-variant">{l(shop.description)}</p>
          {hours && (
            <p class="min-h-7 text-title-m font-medium" aria-live="polite">
              {opening && <Lamp on={!!open}>{openingText(opening, online, i18n)}</Lamp>}
            </p>
          )}
          {(contacts.length > 0 || map) && (
            <ul class="flex flex-wrap gap-2.5">
              {contacts.map((c, i) => (
                <li key={c.id} class="max-w-full">
                  <a href={c.href} data-ripple data-tooltip={c.text} {...(c.id === 'whatsapp' ? { target: '_blank', rel: 'noopener' } : {})} class={`${PILL} ${i ? 'border border-outline' : 'bg-on-night text-night'}`}>
                    <SvgIcon name={c.icon} class="size-5 shrink-0" />
                    {t(`about.${c.id}`)}
                  </a>
                </li>
              ))}
              {map && (
                <li>
                  <a href={map} target="_blank" rel="noopener" data-ripple class={`${PILL} ${contacts.length ? 'border border-outline' : 'bg-on-night text-night'}`}>
                    <SvgIcon name="directions-outline-rounded" class="size-5 shrink-0" />
                    {t('about.directions')}
                  </a>
                </li>
              )}
            </ul>
          )}
        </div>
        <Facade open={hours ? !!open : undefined} sign={doorSign(opening, online, i18n)} photos={photos} class="mx-auto w-full max-w-88 self-end" />
      </section>

      <div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {nothing ? (
          <section class="reveal flex flex-col items-start gap-4 rounded-[1.5rem] border border-dashed border-outline-variant p-6 md:col-span-2 lg:col-span-3 lg:flex-row lg:items-center lg:gap-6">
            <span class="grid size-14 shrink-0 place-items-center rounded-full bg-sand-raised text-on-sand-raised">
              <SvgIcon name="storefront-outline-rounded" class="size-7" />
            </span>
            <div class="flex max-w-3xl flex-col gap-1">
              <h2 class="font-display text-headline-s">{t('about.none')}</h2>
              <p class="text-body-l text-on-surface-variant">{t('about.none.text')}</p>
            </div>
          </section>
        ) : (
          <>
            <Card icon="schedule-outline-rounded" title={t(online ? 'about.answers' : 'about.hours')} waiting={!hours}>
              {hours ? (
                <>
                  <Week hours={hours} zone={zone} now={now} i18n={i18n} />
                  <p class="px-2.5 text-body-m text-on-surface-variant">
                    {now !== undefined && elsewhere(zone, now) && `${t('about.timeThere', { time: timeThere(zone, now, intl) })} `}
                    {t('about.holidays')}
                  </p>
                </>
              ) : (
                <p class="text-body-l text-on-surface-variant">{t(contacts.length ? 'about.hours.askFirst' : 'about.hours.none')}</p>
              )}
            </Card>

            <Card icon="location-on-outline-rounded" title={t(online ? 'about.online' : 'about.where')} waiting={!online && !address.length && !place}>
              {online ? (
                <p class="text-body-l text-on-surface-variant">{t('about.online.text')}</p>
              ) : (
                <>
                  {address.length > 0 && (
                    <dl>
                      <Line label={t('about.address')} text={address} copy={copy(t('about.address'))} />
                    </dl>
                  )}
                  {place?.landmark && (
                    <p class="flex items-start gap-3 rounded-2xl bg-surface-container p-3.5 text-body-l">
                      <SvgIcon name="directions-outline-rounded" class="mt-0.5 size-5 shrink-0 text-brand" />
                      {l(place.landmark)}
                    </p>
                  )}
                  {!place && <p class="text-body-m text-on-surface-variant">{t(address.length ? 'about.where.ask' : 'about.where.none')}</p>}
                  {map && (
                    <a href={map} target="_blank" rel="noopener" data-ripple class="state-layer press-morph mt-auto inline-flex h-11 w-fit items-center gap-2 rounded-full border border-outline-variant px-4 text-label-l font-medium">
                      {t('about.map')}
                      <SvgIcon name="open-in-new-rounded" class="size-4" />
                    </a>
                  )}
                </>
              )}
            </Card>

            <Card icon="receipt-long-outline-rounded" title={t('about.seller')} waiting={!seller}>
              {seller ? (
                <>
                  <dl class="flex flex-col gap-3.5">
                    <Line label={t('about.registered')} text={[seller.name]} copy={copy(t('about.registered'))} />
                    {(online || place?.address) && <Line label={t('about.registeredAddress')} text={seller.address} copy={copy(t('about.registeredAddress'))} />}
                    {seller.ids?.map((x) => (
                      <Line key={x.value} label={l(x.label)} text={[x.value]} copy={copy(l(x.label))} />
                    ))}
                  </dl>
                  <p class="text-body-m text-on-surface-variant">{t('about.seller.receipts')}</p>
                </>
              ) : (
                <p class="text-body-l text-on-surface-variant">{t('about.seller.none')}</p>
              )}
            </Card>
          </>
        )}

        <Card icon="shopping-bag-outline-rounded" title={t('about.buying')} class={`lg:col-span-2 ${nothing ? '' : 'md:max-lg:order-last md:max-lg:col-span-2'}`}>
          <ul class={`grid gap-4 [&>ul>li>span:first-child]:bg-surface-container-high sm:grid-cols-2 ${nothing ? 'md:max-lg:grid-cols-1' : ''}`}>
            <DeliveryFacts locale={locale} view="glance" />
            {paid && (
              <li class="flex items-center gap-3">
                <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-container-high text-on-surface-variant">
                  <SvgIcon name="payments-outline-rounded" class="size-5" />
                </span>
                <span class="text-body-m">{t('about.pay', { ways: paid })}</span>
              </li>
            )}
          </ul>
        </Card>

        <Card icon="lock-outline-rounded" title={t('about.real')}>
          <ul class="flex flex-col gap-3">
            <Point icon="public-rounded">
              {before}
              {/* Whole on a line of its own rather than cut at a hyphen. */}
              <span class="inline-block max-w-full font-medium wrap-anywhere">{host}</span>
              {after}
            </Point>
            <Point icon="payments-outline-rounded">{t(cash ? 'about.real.payCash' : 'about.real.pay')}</Point>
            <Point icon="block-rounded">{t(contacts.length ? 'about.real.doubtAsk' : 'about.real.doubt')}</Point>
          </ul>
        </Card>
      </div>
    </div>
  );
}

const timeThere = (zone: string, now: number, intl: string) => timeName(written(clockIn(zone, now).minutes), intl);
