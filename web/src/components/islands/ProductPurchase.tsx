// Choosing and buying a piece: colour (named as you pick it), size with stock
// shown on each chip, quantity and a full-width "Add to bag". On phones a slim
// bar with the same button stays at the bottom while the main one is out of
// view; it lives in a portal so no animated ancestor can trap it. Where the
// shop sends alerts, a sold-out size can be picked too, and the button then
// asks to be told when it is back (AlertSheet.tsx).
import { useStore } from '@nanostores/preact';
import { createPortal, lazy, Suspense } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { alertChannels, type AlertKind } from '@/lib/alerts';
import { createI18n, type Localized } from '@/lib/i18n';
import { isSoldOut, offSale, variantKey, variantStock, type Availability } from '@/lib/inventory';
import { kindOf, sayLength, unitFor, type Measures, type Unit } from '@/lib/measures';
import { pageCountry } from '@/lib/market';
import { $alerts, alertFor, refreshAlerts } from '@/stores/alerts';
import { addToCart, MAX_QUANTITY } from '@/stores/cart';
import { $closed } from '@/stores/offers';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';
import { Chip, QuantityStepper } from './ui';
import { useStock } from './use-stock';

const SizeGuide = lazy(() => import('./SizeGuide'));
const AlertSheet = lazy(() => import('./AlertSheet'));

interface Props {
  id: string;
  locale: string;
  name: Localized;
  brand: string;
  price: number;
  colors: { id: string; label: Localized; hex: string }[];
  sizes: string[];
  sizeLabels: Record<string, string>;
  category: string;
  subcategory: string;
  /** What each size measures, once the shop has measured it. */
  measures?: Measures;
  /** Build-time stock snapshot; refreshed from the API when live stock is on. */
  availability?: Availability;
  image: string;
  /** Photo per colour id, for colours that have their own photo. */
  colorImages?: Record<string, string>;
  path: string;
}

export default function ProductPurchase(props: Props) {
  const i18n = createI18n(props.locale);
  const { t, l, price } = i18n;
  const [all, putStock] = useStock(props.availability ? { [props.id]: props.availability } : {}, [props.id]);
  const stock = all[props.id];
  const [color, setColor] = useState(props.colors[0]!.id);
  const [size, setSize] = useState(props.sizes.length === 1 ? props.sizes[0]! : '');
  const [added, setAdded] = useState(false);
  const [needSize, setNeedSize] = useState(false);
  const [shake, setShake] = useState(0);
  const [quantity, setQuantity] = useState(1);
  const [barOn, setBarOn] = useState(false);
  const [guide, setGuide] = useState(false);
  const [asking, setAsking] = useState<AlertKind>();
  // The page is built without what this browser asked for.
  const alerts = useStore($alerts);
  const [here, setHere] = useState(false);
  useEffect(() => {
    setHere(true);
    void refreshAlerts(props.id);
    // The link in an alert opens on the colour and size it is about.
    const link = new URLSearchParams(location.search);
    const [c, s] = [link.get('color'), link.get('size')];
    if (c && props.colors.some((x) => x.id === c)) pickColor(c);
    if (s && props.sizes.includes(s)) setSize(s);
  }, []);
  const kind = kindOf(props.category, props.subcategory);
  // The page is built in centimetres and follows the shopper's country as it opens.
  const [unit, setUnit] = useState<Unit>('cm');
  useEffect(() => setUnit(unitFor(pageCountry())), []);
  const facts = kind?.measures.flatMap((m) => {
    const mm = props.measures?.[size]?.[m];
    return mm === undefined ? [] : [`${t(`measure.${m}`)} ${sayLength(mm, m, i18n.intl, unit)}`];
  });
  const mainButton = useRef<HTMLButtonElement>(null);
  const sizes = useRef<HTMLFieldSetElement>(null);

  // Landing on a colour's photo in the gallery selects that colour here.
  useEffect(() => {
    const onGallery = (e: Event) => {
      const { productId, color: picked } = (e as CustomEvent<{ productId: string; color: string }>).detail;
      if (productId === props.id && props.colors.some((c) => c.id === picked)) setColor(picked);
    };
    window.addEventListener('z:gallery-color', onGallery);
    return () => window.removeEventListener('z:gallery-color', onGallery);
  }, [props.id]);

  // The phone bar shows while the main button is off screen.
  useEffect(() => {
    const el = mainButton.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setBarOn(!e!.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const soldOut = isSoldOut(stock, props.colors.map((c) => c.id), props.sizes);
  const chosen = size ? variantStock(stock, color, size) : undefined;
  const limit = Math.min(MAX_QUANTITY, chosen?.left ?? MAX_QUANTITY);
  const closed = useStore($closed);
  /** Whether the shop can tell somebody about this product. */
  const tells = !closed && !offSale(stock) && alertChannels().length > 0;
  const gone = soldOut || chosen?.state === 'out_of_stock';
  const waiting = tells && gone;
  const unavailable = closed || (gone && !waiting);
  const listed = here && waiting && !!size && !!alertFor(alerts, props.id, 'back', variantKey(color, size));
  const cheaper = here && !!alertFor(alerts, props.id, 'price');
  const colour = props.colors.find((c) => c.id === color)!;

  // A sold-out size cannot stay selected when the colour changes, unless they can ask for it.
  useEffect(() => {
    if (!tells && size && variantStock(stock, color, size).state === 'out_of_stock' && props.sizes.length > 1) setSize('');
    setQuantity((q) => Math.max(1, Math.min(q, limit)));
  }, [color, size, stock]);

  function pickColor(id: string) {
    setColor(id);
    haptic(6);
    // The gallery moves to this colour's photo, if it has one.
    window.dispatchEvent(new CustomEvent('z:color', { detail: { productId: props.id, color: id } }));
  }

  function add(fromBar = false) {
    if (!size) {
      setNeedSize(true);
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
      if (fromBar) sizes.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (unavailable) return;
    if (waiting) return setAsking('back');
    addToCart(
      {
        id: props.id,
        name: props.name,
        brand: props.brand,
        color,
        colorLabel: colour.label,
        size,
        unitPrice: props.price,
        image: props.colorImages?.[color] ?? props.image,
        path: props.path,
      },
      quantity,
    );
    // The next piece starts from one again.
    setQuantity(1);
    setAdded(true);
    haptic([10, 40, 10]);
    window.setTimeout(() => setAdded(false), 1800);
  }

  const buttonIcon = closed ? 'door-front-outline-rounded' : unavailable ? 'block-rounded' : listed ? 'notifications-active-rounded' : waiting ? 'notifications-outline-rounded' : added ? 'check-rounded' : 'local-mall-outline-rounded';
  const buttonLabel = closed ? t('product.closed') : unavailable ? t('product.soldOut') : listed ? t('alert.listed') : waiting ? t('alert.button') : added ? t('product.added') : t('product.addToCart');

  return (
    <div class="flex flex-col gap-6 lg:gap-5">

      <fieldset class="flex flex-col gap-3">
        <legend class="mb-3 flex items-baseline gap-2">
          <span class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{t('product.colour')}</span>
          <span key={color} class="animate-fade-in text-title-m">{l(colour.label)}</span>
        </legend>
        <div class="flex flex-wrap gap-3">
          {props.colors.map((c) => (
            <label key={c.id} class="cursor-pointer" data-tooltip={l(c.label)}>
              <input type="radio" name="color" value={c.id} checked={color === c.id} onChange={() => pickColor(c.id)} class="peer sr-only" aria-label={l(c.label)} />
              {/* An SVG fill, not a style attribute, so the strict CSP allows it. */}
              <svg
                viewBox="0 0 40 40"
                aria-hidden="true"
                class="block size-10 overflow-hidden rounded-full border border-outline-variant outline-1 outline-offset-3 outline-transparent transition-[outline-color,border-radius,scale] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:scale-105 peer-checked:rounded-[14px] peer-checked:outline-on-surface peer-focus-visible:outline-2 peer-focus-visible:outline-secondary"
              >
                <rect width="40" height="40" fill={c.hex} />
              </svg>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset ref={sizes} class="relative flex flex-col gap-3">
        <legend class="mb-3 flex items-baseline gap-2 pr-36">
          <span class="text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{t('product.size')}</span>
          {size && <span key={size} class="animate-fade-in text-title-m">{props.sizeLabels[size] ?? size}</span>}
        </legend>
        <div key={shake} class={`flex flex-wrap gap-2 ${shake ? 'animate-field-shake' : ''}`}>
          {props.sizes.map((s) => {
            const out = variantStock(stock, color, s).state === 'out_of_stock';
            const label = props.sizeLabels[s] ?? s;
            return (
              <Chip
                key={s}
                name="size"
                value={s}
                label={label}
                checked={size === s}
                out={out}
                pickable={tells}
                outLabel={t('product.sizeSoldOut', { size: label })}
                onPick={() => {
                  setSize(s);
                  setNeedSize(false);
                }}
              />
            );
          })}
        </div>
        {kind && (
          <button type="button" data-ripple aria-haspopup="dialog" onClick={() => setGuide(true)} class="state-layer press-morph absolute -top-9.5 right-0 inline-flex h-11 items-center gap-2 rounded-full px-3 text-label-l font-medium whitespace-nowrap">
            <SvgIcon name="straighten-rounded" class="size-5 text-brand" />
            {t(props.measures ? 'product.measures' : 'product.sizeHelp')}
          </button>
        )}
        {facts && facts.length > 0 && (
          <p key={size} class="flex animate-fade-in flex-wrap gap-x-4 gap-y-0.5 px-1 text-body-m text-on-surface-variant tabular-nums">
            {facts.map((x) => (
              <span key={x}>{x}</span>
            ))}
          </p>
        )}
        {needSize && (
          <p class="flex items-center gap-2 text-body-m text-error" role="alert">
            <SvgIcon name="error-outline-rounded" class="size-5" />
            {t('product.chooseSize')}
          </p>
        )}
        {chosen?.state === 'low_stock' && (
          <p class="flex items-center gap-2 text-label-l font-medium text-tertiary">
            <SvgIcon name="schedule-outline-rounded" class="size-5" />
            {t('product.onlyLeft', { count: chosen.left! })}
          </p>
        )}
      </fieldset>

      <div class="flex items-center gap-2">
        {!waiting && <QuantityStepper value={quantity} max={limit} onChange={setQuantity} label={t('product.quantity')} less={t('product.decrease')} more={t('product.increase')} disabled={unavailable} size="l" />}
        <button
          ref={mainButton}
          type="button"
          data-ripple
          onClick={() => add()}
          disabled={unavailable}
          class="state-layer press-morph inline-flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-inverse-surface px-6 text-label-l font-medium tracking-[0.16em] max-[23rem]:px-3 max-[23rem]:tracking-[0.08em] text-inverse-on-surface uppercase transition-[background-color] duration-(--duration-effects) disabled:bg-surface-container-highest disabled:text-on-surface-variant data-[done]:bg-tertiary data-[done]:text-on-tertiary data-[listed]:bg-secondary-container data-[listed]:text-on-secondary-container"
          data-done={(added && !waiting) || undefined}
          data-listed={listed || undefined}
        >
          <SvgIcon key={buttonIcon} name={buttonIcon} class="size-5 shrink-0 animate-pop-in" />
          <span class="truncate">{buttonLabel}</span>
        </button>
      </div>
      {tells && !gone && (
        <button type="button" data-ripple aria-haspopup="dialog" onClick={() => setAsking('price')} class="state-layer press-morph -mt-3 inline-flex h-11 max-w-full items-center gap-2 self-center rounded-full px-4 text-label-l font-medium lg:-mt-2.5">
          <SvgIcon key={String(cheaper)} name={cheaper ? 'notifications-active-rounded' : 'trending-down-rounded'} class="size-5 shrink-0 animate-pop-in text-brand" />
          <span class="truncate">{t(cheaper ? 'alert.price.listed' : 'alert.price.ask')}</span>
        </button>
      )}
      {/* Under the button: the main task stays in view, the note explains it. */}
      {waiting && (
        <p key={`${color}${size}`} class="-mt-3 flex animate-fade-in items-start gap-3 px-1 text-body-m lg:-mt-2" aria-live="polite">
          <SvgIcon name="inventory-2-outline-rounded" class="size-5 shrink-0 text-brand" />
          {listed ? t('alert.product.listed') : size ? t('alert.product.back', { variant: [l(colour.label), ...(props.sizes.length > 1 ? [props.sizeLabels[size] ?? size] : [])].join(' · ') }) : t('alert.product.pick')}
        </p>
      )}
      {(closed || (soldOut && !waiting)) && (
        <p class="flex items-start gap-3 rounded-2xl border border-outline-variant/70 p-4 text-body-m">
          <SvgIcon name="info-outline-rounded" class="size-5 shrink-0" />
          {t(closed ? 'product.closedNote' : 'product.soldOutNote')}
        </p>
      )}
      <p class="sr-only" aria-live="polite">
        {added ? t('product.addedAnnouncement', { name: l(props.name) }) : ''}
      </p>

      {guide && (
        <Suspense fallback={null}>
          <SizeGuide
            name={l(props.name)}
            path={i18n.href(props.path)}
            category={props.category}
            subcategory={props.subcategory}
            sizes={props.sizes}
            sizeLabels={props.sizeLabels}
            measures={props.measures}
            size={size}
            soldOut={(s) => variantStock(stock, color, s).state === 'out_of_stock'}
            pickable={tells}
            i18n={i18n}
            onPick={(s) => (setSize(s), setNeedSize(false), haptic(8))}
            onClose={() => setGuide(false)}
          />
        </Suspense>
      )}

      {asking && (
        <Suspense fallback={null}>
          <AlertSheet
            kind={asking}
            about={{ id: props.id, name: props.name, brand: props.brand, image: props.colorImages?.[color] ?? props.image, path: props.path, price: props.price, ...(asking === 'back' ? { color: colour, size } : {}) }}
            i18n={i18n}
            onStock={putStock}
            onClose={() => setAsking(undefined)}
          />
        </Suspense>
      )}

      {typeof document !== 'undefined' &&
        createPortal(
          <div
            class="lux-buy-bar fixed inset-x-0 bottom-0 z-30 border-t border-outline-variant/60 bg-surface/90 px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] backdrop-blur-xl lg:hidden"
            data-on={barOn || undefined}
            inert={!barOn}
            aria-hidden={!barOn}
          >
            <div class="mx-auto flex max-w-xl items-center gap-3">
              <img src={props.colorImages?.[color] ?? props.image} alt="" width={44} height={44} class="size-11 shrink-0 rounded-full object-cover" />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-label-l font-medium">{l(props.name)}</span>
                <span class="truncate text-label-m text-on-surface-variant">
                  {[l(colour.label), size ? (props.sizeLabels[size] ?? size) : t('product.pickSize')].join(' · ')} · <span class="tabular-nums">{price(props.price)}</span>
                </span>
              </span>
              <button
                type="button"
                data-ripple
                onClick={() => add(true)}
                disabled={unavailable}
                class="state-layer press-morph inline-flex h-12 shrink-0 items-center gap-2 rounded-full bg-inverse-surface px-5 text-label-l font-medium text-inverse-on-surface disabled:bg-surface-container-highest disabled:text-on-surface-variant data-[done]:bg-tertiary data-[done]:text-on-tertiary data-[listed]:bg-secondary-container data-[listed]:text-on-secondary-container"
                data-done={(added && !waiting) || undefined}
                data-listed={listed || undefined}
              >
                <SvgIcon key={buttonIcon} name={buttonIcon} class="size-5 animate-pop-in" />
                {unavailable || waiting ? buttonLabel : added ? t('product.added') : t('product.addShort')}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
