// The story of one piece from the shopping history: how often it was looked
// at and every order it was bought in. A side sheet on wide screens and a
// bottom sheet on phones, built on <dialog> so focus, Escape and the
// backdrop behave natively; it slides out before it closes.
import { useEffect, useRef } from 'preact/hooks';
import type { Order } from '@/lib/account';
import type { I18n } from '@/lib/i18n';
import type { Piece } from '@/lib/pieces';
import { statusById } from '@/lib/site-data';
import type { Viewed } from '@/stores/history';
import { haptic } from './fields';
import { StatusBadge, orderNumber, type StatusIcons } from './orders-ui';
import { SvgIcon } from './SvgIcon';

const CLOSE_MS = 280;

interface Props {
  entry: Viewed;
  piece: Piece;
  brand: string;
  image?: string;
  orders: Order[] | null;
  i18n: I18n;
  icons: StatusIcons;
  thumbs: Record<string, string>;
  ago: (iso: string) => string;
  onClose: () => void;
  onForget: () => void;
}

export function HistorySheet({ entry, piece, brand, image, orders, i18n, icons, thumbs, ago, onClose, onForget }: Props) {
  const { t, l, href, date, cents, size } = i18n;
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);

  const close = (after?: () => void) => {
    const dialog = ref.current;
    if (!dialog || closing.current) return;
    closing.current = true;
    dialog.setAttribute('data-closing', '');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(
      () => {
        dialog.close();
        after?.();
        onClose();
      },
      reduced ? 0 : CLOSE_MS,
    );
  };

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    haptic(6);
    const cancel = (e: Event) => (e.preventDefault(), close());
    dialog.addEventListener('cancel', cancel);
    return () => dialog.removeEventListener('cancel', cancel);
  }, []);

  const lines = (orders ?? []).flatMap((o) => o.items.filter((it) => it.productId === entry.id).map((it, i) => ({ order: o, line: it, key: `${o.orderId}-${i}` })));
  const bought = lines.filter(({ order }) => (statusById(order.status)?.step ?? 0) >= 0);
  const boughtCount = bought.reduce((n, { line }) => n + line.quantity, 0);
  const boughtTotal = bought.reduce((n, { line }) => n + line.unitPriceCents * line.quantity, 0);
  const looks = entry.count ?? 1;

  return (
    <dialog
      ref={ref}
      class="lux-sheet"
      aria-labelledby="piece-sheet-title"
      // A click on the dialog itself (not its panel) is a click on the backdrop.
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div class="lux-sheet-panel flex flex-col overflow-hidden bg-surface-container-low text-on-surface">
        <span aria-hidden="true" class="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-on-surface-variant/40 md:hidden" />
        <div class="flex shrink-0 items-center justify-between gap-3 px-5 pt-3 pb-2 md:px-6 md:pt-5">
          <p class="text-label-m tracking-[0.22em] text-on-surface-variant uppercase">{t('account.piece.eyebrow')}</p>
          <button
            type="button"
            data-ripple
            class="state-layer press-morph grid size-10 place-items-center rounded-full border border-outline-variant text-on-surface-variant hover:text-on-surface"
            aria-label={t('common.close')}
            data-tooltip={t('common.close')}
            onClick={() => close()}
          >
            <SvgIcon name="close-rounded" class="size-5" />
          </button>
        </div>

        <div class="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-5 pb-6 md:px-6">
          {/* The piece */}
          <div class="grid grid-cols-[6.5rem_minmax(0,1fr)] items-end gap-4 md:grid-cols-[8.5rem_minmax(0,1fr)]">
            <div class="lux-sheet-image aspect-[4/5] overflow-hidden rounded-2xl bg-surface-container">
              {image && <img src={image} alt="" class="size-full object-cover" />}
            </div>
            <div class="flex min-w-0 flex-col gap-1">
              <span class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{brand}</span>
              <h2 id="piece-sheet-title" class="font-display text-headline-s text-balance">
                {l(piece.name)}
              </h2>
              <p class="flex flex-wrap items-baseline gap-x-2 text-body-m">
                <span class="font-medium whitespace-nowrap tabular-nums">{i18n.price(piece.price)}</span>
                <span class="text-body-s text-on-surface-variant">{t('account.piece.priceToday')}</span>
              </p>
            </div>
          </div>

          {/* Looking */}
          <section aria-labelledby="piece-looks" class="flex flex-col gap-3">
            <h3 id="piece-looks" class="font-display text-title-l">
              {t('account.piece.yourHistory')}
            </h3>
            <dl class="grid grid-cols-3 overflow-hidden rounded-2xl border border-outline-variant/70">
              {[
                { label: t('account.piece.looked'), value: t('account.piece.times', { count: looks }) },
                { label: t('account.piece.first'), value: date(entry.first ?? entry.at) },
                { label: t('account.piece.last'), value: ago(entry.at) },
              ].map((s, i) => (
                <div key={s.label} class={`flex min-w-0 flex-col gap-1 p-3 ${i ? 'border-l border-outline-variant/70' : ''}`}>
                  <dt class="text-label-m tracking-[0.12em] text-on-surface-variant uppercase">{s.label}</dt>
                  <dd class="text-body-m font-medium text-pretty">{s.value}</dd>
                </div>
              ))}
            </dl>
          </section>

          {/* Buying */}
          <section aria-labelledby="piece-orders" class="flex flex-col gap-3">
            <div class="flex flex-wrap items-baseline justify-between gap-x-3">
              <h3 id="piece-orders" class="font-display text-title-l">
                {t('account.piece.purchases')}
              </h3>
              {boughtCount > 0 && <span class="text-body-s text-on-surface-variant">{t('account.piece.bought', { count: boughtCount, total: cents(boughtTotal) })}</span>}
            </div>
            {orders === null ? (
              <p class="text-body-m text-on-surface-variant">{t('common.loading')}</p>
            ) : lines.length === 0 ? (
              <p class="flex items-start gap-3 rounded-2xl border border-dashed border-outline-variant p-4 text-body-m text-on-surface-variant">
                <SvgIcon name="shopping-bag-outline-rounded" class="mt-0.5 size-5 shrink-0" />
                {t('account.piece.notBought')}
              </p>
            ) : (
              <ul class="flex flex-col gap-2.5">
                {lines.map(({ order, line, key }) => (
                  <li key={key}>
                    <a
                      href={href(`/account/order/?id=${encodeURIComponent(order.orderId)}`)}
                      data-ripple
                      class="state-layer group flex items-center gap-3 rounded-2xl border border-outline-variant/70 bg-surface p-3"
                    >
                      <span class="size-14 shrink-0 overflow-hidden rounded-xl bg-surface-container">
                        {thumbs[line.productId] && <img src={thumbs[line.productId]} alt="" loading="lazy" class="size-full object-cover" />}
                      </span>
                      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span class="flex items-baseline justify-between gap-2">
                          <span class="truncate font-display text-title-m">{t('order.title', { id: orderNumber(order.orderId) })}</span>
                          <span class="text-body-m font-medium whitespace-nowrap tabular-nums">{cents(line.unitPriceCents * line.quantity)}</span>
                        </span>
                        <span class="truncate text-body-s text-on-surface-variant">
                          {date(order.createdAt)} · {t('account.piece.line', { size: size(line.size), qty: line.quantity })}
                        </span>
                        <span class="mt-1 flex items-center justify-between gap-2">
                          <StatusBadge order={order} i18n={i18n} icons={icons} />
                          <span class="inline-flex items-center gap-1 text-label-m tracking-[0.14em] text-on-surface-variant uppercase transition-colors group-hover:text-on-surface">
                            {t('account.piece.viewOrder')}
                            <SvgIcon name="chevron-right-rounded" class="size-4 transition-transform group-hover:translate-x-0.5" />
                          </span>
                        </span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div class="flex shrink-0 flex-col-reverse items-stretch gap-2 border-t sm:flex-row sm:items-center sm:justify-between sm:gap-3 border-outline-variant/70 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-6">
          <button
            type="button"
            data-ripple
            class="state-layer press-morph inline-flex h-11 items-center justify-center gap-2 rounded-full px-3 text-label-l text-on-surface-variant hover:text-error"
            onClick={() => close(onForget)}
          >
            <SvgIcon name="delete-outline-rounded" class="size-5" />
            {t('account.piece.remove')}
          </button>
          <a
            href={href(`/products/${entry.id}/`)}
            data-ripple
            class="state-layer press-morph group inline-flex h-12 items-center justify-center gap-2 rounded-full bg-inverse-surface px-6 text-inverse-on-surface text-label-m font-medium tracking-[0.16em] uppercase"
          >
            {t('account.piece.shop')}
            <SvgIcon name="arrow-forward-rounded" class="size-4 transition-transform group-hover:translate-x-0.5" />
          </a>
        </div>
      </div>
    </dialog>
  );
}
