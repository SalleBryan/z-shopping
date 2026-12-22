// The ways to pay an order, one card each, with the amount that will really be
// asked for in the currency it is asked in. Used at checkout and, for an order
// still waiting for its payment, on the order page.
import type { I18n } from '@/lib/i18n';
import { paymentMethod, walletNames, type PaymentWay } from '@/lib/payments';
import { ChoiceCard } from './ui';

export function PaymentOptions({ i18n, ways, value, onChange, icons }: {
  i18n: I18n;
  ways: PaymentWay[];
  value?: string;
  onChange: (method: string) => void;
  /** Paths for the icons named in payment-methods.json. */
  icons: Record<string, string>;
}) {
  const { t, l, money, intl } = i18n;
  return (
    <div class="flex flex-col gap-2.5" role="radiogroup" aria-label={t('checkout.payment')}>
      {ways.map((way) => {
        const method = paymentMethod(way.method)!;
        const names = new Intl.ListFormat(intl, { type: 'disjunction' }).format(walletNames(way.country ?? ''));
        return (
          <ChoiceCard
            key={way.method}
            name="payment"
            value={way.method}
            checked={value === way.method}
            onPick={() => onChange(way.method)}
            icon={icons[method.icon]}
            title={l(method.label)}
            detail={names ? `${names} · ${i18n.country(way.country!)}` : undefined}
            note={t(`payment.${way.method}.note`)}
            amount={money(way.amount, way.currency)}
          />
        );
      })}
    </div>
  );
}
