// The ways to pay an order, one card each, with the amount that will really be
// asked for in the currency it is asked in. Used at checkout and, for an order
// still waiting for its payment, on the order page. One that asks for a part
// before the order leaves shows both parts, and how the first can be paid.
import type { I18n } from '@/lib/i18n';
import { paymentMethod, walletNames, wholeOf, type PaymentOffer, type PaymentWay } from '@/lib/payments';
import { Reveal } from './fields';
import { TwoParts } from './TwoParts';
import { Chip, ChoiceCard } from './ui';

/** How the first part of a way to pay is paid: as picked, or the first way there is. */
export const firstWay = (way?: PaymentOffer, picked?: string): PaymentWay | undefined => way?.first?.ways.find((w) => w.method === picked) ?? way?.first?.ways[0];

/** What it comes to: exactly its two parts, when both are in the same money. */
export const wholePrice = ({ first, ...way }: PaymentOffer, before?: PaymentWay) => (first && before ? (wholeOf({ ...way, first: { ...before, cents: first.cents } }) ?? first.whole) : way.amount);

export function PaymentOptions({ i18n, ways, value, onChange, first, onFirst, total, icons }: {
  i18n: I18n;
  ways: PaymentOffer[];
  value?: string;
  onChange: (method: string) => void;
  /** How the part before it leaves is paid. */
  first?: string;
  onFirst: (method: string) => void;
  /** What the order costs, in hundredths of the shop's currency. */
  total: number;
  /** Paths for the icons named in payment-methods.json. */
  icons: Record<string, string>;
}) {
  const { t, l, money, intl } = i18n;
  return (
    <div class="flex flex-col gap-2.5" role="radiogroup" aria-label={t('checkout.payment')}>
      {ways.map((way) => {
        const method = paymentMethod(way.method)!;
        const names = (w?: PaymentWay) => new Intl.ListFormat(intl, { type: 'disjunction' }).format(walletNames(w?.country ?? ''));
        const before = firstWay(way, first);
        const card = (
          <ChoiceCard
            key={way.method}
            name="payment"
            value={way.method}
            checked={value === way.method}
            onPick={() => onChange(way.method)}
            icon={icons[method.icon]}
            title={l(method.label)}
            detail={names(way) ? `${names(way)} · ${i18n.country(way.country!)}` : undefined}
            note={before ? t('payment.first.note', { amount: money(before.amount, before.currency) }) : t(`payment.${way.method}.note`)}
            amount={money(wholePrice(way, before), way.currency)}
          />
        );
        if (!way.first || !before) return card;
        return (
          <div key={way.method} class="flex flex-col">
            {card}
            <Reveal open={value === way.method}>
              <div class="pt-2.5">
                <TwoParts
                  share={way.first.cents / total}
                  now={{ title: t('payment.first.now'), detail: [l(paymentMethod(before.method)!.label), names(before)].filter(Boolean).join(' · '), amount: money(before.amount, before.currency) }}
                  later={{ title: t('payment.first.later'), amount: money(way.amount, way.currency) }}
                >
                  {way.first.ways.length > 1 && (
                    <div class="flex flex-col gap-2">
                      <span class="text-label-l text-on-surface-variant">{t('payment.first.with')}</span>
                      <div role="radiogroup" aria-label={t('payment.first.with')} class="flex flex-wrap gap-2">
                        {way.first.ways.map((w) => (
                          <Chip key={w.method} name="payment-first" value={w.method} label={l(paymentMethod(w.method)!.label)} checked={w.method === before.method} onPick={() => onFirst(w.method)} />
                        ))}
                      </div>
                    </div>
                  )}
                  <p class="text-body-m text-on-surface-variant">{t('payment.first.promise')}</p>
                </TwoParts>
              </div>
            </Reveal>
          </div>
        );
      })}
    </div>
  );
}
