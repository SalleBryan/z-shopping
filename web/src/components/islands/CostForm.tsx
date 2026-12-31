// What one piece costs the shop, for those who may see what it earns: on the
// page of a product, and in the summary for one whose cost is not known yet.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import { readPrice, rules, type ProductAction, type ShopProduct } from '@/lib/products';
import { shop } from '@/lib/shop';
import { Field, haptic } from './fields';
import { SvgIcon } from './SvgIcon';
import { Button } from './ui';

interface Props {
  id: string;
  /** What it sells for, when that is on the page. */
  price?: number;
  /** What it costs so far. */
  cost?: number;
  i18n: I18n;
  act: (action: ProductAction) => Promise<ShopProduct>;
  /** What was being typed, and where to keep it. */
  draft?: string;
  onDraft?: (typed?: string) => void;
}

export function CostForm({ id, price, cost, i18n: { t, intl, money }, act, draft, onDraft }: Props) {
  const [typed, setTyped] = useState(draft ?? (cost ? String(cost) : ''));
  const [left, setLeft] = useState(false);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const field = useRef<HTMLInputElement>(null);
  // Someone else's change replaces the cost that was here, not one being typed.
  const saved = useRef(cost);
  useEffect(() => {
    setTyped((now) => (readPrice(now) === saved.current && cost ? String(cost) : now));
    saved.current = cost;
  }, [cost]);

  const now = readPrice(typed);
  useEffect(() => onDraft?.(typed === '' || now === cost ? undefined : typed), [typed, cost]);
  const amount = (n: number) => money(String(n), shop.currency);
  const missing = now === undefined && (shake > 0 || (left && typed !== ''));
  const earns = price !== undefined && now !== undefined ? price - now : undefined;
  const save = async (e: Event) => {
    e.preventDefault();
    if (busy || (now !== undefined && now === cost)) return;
    if (now === undefined) {
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
      return field.current?.focus();
    }
    setBusy(true);
    setError('');
    try {
      await act({ do: 'cost', id, cost: now, ...(cost ? { was: cost } : {}) });
      setDone(true);
      setLeft(false);
      haptic([10, 40, 10]);
    } catch (err) {
      setError(t(err instanceof AccountError ? err.key : 'auth.error.generic'));
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
    }
    setBusy(false);
  };
  return (
    <form noValidate onSubmit={save} class="@container flex flex-col gap-3">
      <div class="grid gap-3 @md:grid-cols-[minmax(0,1fr)_auto]">
        <Field
          label={t('cost.label')}
          value={typed}
          onInput={(value) => (setTyped(value), setDone(false), setError(''), setShake(0))}
          onBlur={() => setLeft(true)}
          inputRef={field}
          inputMode="numeric"
          autoComplete="off"
          maxLength={16}
          shake={shake}
          error={error || (missing ? t('products.price.wrong', { min: 1, max: new Intl.NumberFormat(intl).format(rules.maxPrice) }) : undefined)}
          hint={t('cost.hint')}
          trailing={<span class="pr-3.5 text-label-l text-on-surface-variant">{shop.currency}</span>}
        />
        <Button type="submit" variant="inverse" class="h-14 rounded-full px-7" busy={busy} disabled={now !== undefined && now === cost}>
          {t('cost.save')}
        </Button>
      </div>
      {earns !== undefined && (
        <p key={Math.sign(earns)} class="flex animate-fade-in items-center gap-2.5 text-body-m tabular-nums" aria-live="polite">
          <SvgIcon name={earns < 0 ? 'trending-down-rounded' : 'savings-outline-rounded'} class={`size-5 shrink-0 ${earns < 0 ? 'text-error' : 'text-brand'}`} />
          {earns < 0 ? t('cost.loses', { amount: amount(-earns) }) : t('cost.earns', { amount: amount(earns), share: new Intl.NumberFormat(intl, { style: 'percent' }).format(earns / price!) })}
        </p>
      )}
      {done && (
        <p role="status" class="flex animate-rise-in items-center gap-2.5 text-body-m font-medium">
          <SvgIcon name="check-circle-rounded" class="size-5 shrink-0 text-brand" />
          {t('cost.saved')}
        </p>
      )}
    </form>
  );
}
