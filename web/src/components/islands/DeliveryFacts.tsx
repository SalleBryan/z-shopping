// What a product page can say about delivery before there is an address: how
// long it takes to the shopper's country, from what price, and from how much
// it is free (src/lib/delivery-areas.ts). The page is built for the shop's own
// country and changed to the shopper's as it opens.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { countryDelivery } from '@/lib/delivery-areas';
import { createI18n } from '@/lib/i18n';
import { pageCountry } from '@/lib/market';
import { shop } from '@/lib/shop';
import { SvgIcon } from './SvgIcon';

interface Props {
  locale: string;
  /** Two lines with icons beside the price, or one line per method in the details. */
  view: 'glance' | 'methods';
}

export default function DeliveryFacts({ locale, view }: Props) {
  const [country, setCountry] = useState(shop.country);
  const [ready, setReady] = useState(false);
  useEffect(() => (setCountry(pageCountry()), setReady(true)), []);
  const i18n = createI18n(locale);
  const { t, l, price } = i18n;
  const facts = countryDelivery(country);
  // Hidden with the other prices until the currency is known.
  const amount = (value: number) => <span data-money={value} key={`${value}-${ready}`} class="whitespace-nowrap tabular-nums">{price(value)}</span>;
  const withAmount = (key: string, value: number) => {
    const [before, after] = t(key, { amount: '{amount}' }).split('{amount}');
    return <>{before}{amount(value)}{after}</>;
  };
  const place = i18n.country(country);

  if (view === 'methods')
    return (
      <ul class="flex flex-col gap-3">
        {facts ? (
          <>
            {facts.methods.map(({ method, from, days }) => (
              <li key={method.id} class="flex items-start justify-between gap-4">
                <span class="flex flex-col">
                  <span>{l(method.label)}</span>
                  <span class="text-label-m">{t('checkout.days', { from: days[0], to: days[1] })}</span>
                </span>
                <span class="text-right">{withAmount('cart.deliveryFrom', from)}</span>
              </li>
            ))}
            <li>{t('product.deliveryAtCheckout')}</li>
          </>
        ) : (
          <li>{t('delivery.none', { country: place })}</li>
        )}
      </ul>
    );

  const row = (icon: Parameters<typeof SvgIcon>[0]['name'], text: ComponentChildren) => (
    <li class="flex items-center gap-3">
      <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface text-on-surface-variant">
        <SvgIcon name={icon} class="size-5" />
      </span>
      <span class="text-body-m">{text}</span>
    </li>
  );
  return (
    <ul class="contents">
      {facts ? row('local-shipping-outline-rounded', t('product.deliveryWindow', { country: place, from: facts.days[0], to: facts.days[1] })) : row('local-shipping-outline-rounded', t('delivery.none', { country: place }))}
      {facts?.freeOver !== undefined && row('redeem-rounded', withAmount('product.freeOver', facts.freeOver))}
    </ul>
  );
}
