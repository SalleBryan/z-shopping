// The Products page's pictures: the product in the shop's window, with its
// price on a tag that swings and turns over as the price changes, behind a
// shutter while it is off sale; and where a price stands among the others of
// its department; and a product being edited, as customers will see it
// (AdminPiece.tsx). The looks are in global.css ("The shop's window").
import { Fragment } from 'preact';
import type { I18n } from '@/lib/i18n';
import type { standing } from '@/lib/products';
import { haptic } from './fields';
import { Emblem, LABEL, Stage } from './stage';

/** `was` is on the tag, struck through, while `price` is not saved yet. */
export function ShopWindow({ image, price, was, hidden, i18n: { t } }: { image?: string; price: string; was?: string; hidden: boolean; i18n: I18n }) {
  return (
    <Stage label={t('products.window')} detail={t(was ? 'products.window.draft' : hidden ? 'products.tag.hidden' : 'products.window.on')}>
      <div aria-hidden="true" class="lux-window mx-auto" data-shut={hidden || undefined}>
        <div class="lux-window-arch">
          <img src={image} alt="" width={480} height={480} class="lux-settle size-full object-cover" />
          <span class="lux-window-light" />
          <span class="lux-window-shutter">
            <Emblem id="shutter" class="size-10" />
          </span>
        </div>
        <span class="lux-window-sill" />
        <span class="lux-price-tag">
          <span key={price} class="lux-price-card">
            <span class="font-display text-title-l leading-tight whitespace-nowrap lining-nums tabular-nums">{price}</span>
            {was && <span class="text-label-m whitespace-nowrap tabular-nums line-through opacity-65">{was}</span>}
          </span>
        </span>
      </div>
    </Stage>
  );
}

/** One mark for each price in the department, from the lowest up; this one's stands out and moves with it. */
export function PriceLadder({ place, department, i18n: { t } }: { place: NonNullable<ReturnType<typeof standing>>; department: string; i18n: I18n }) {
  const { below, of } = place;
  return (
    <section class="flex flex-col gap-3 rounded-[1.25rem] border border-outline-variant/60 p-4">
      <h3 class={`${LABEL} text-on-surface-variant`}>{t('products.stands')}</h3>
      <div aria-hidden="true" class="lux-ladder" data-tooltip={t('products.stands.tip')}>
        {Array.from({ length: of + 1 }, (_, i) => (
          <span key={i} data-here={i === below || undefined} style={{ '--i': i / of }} />
        ))}
      </div>
      <p class="text-body-m">{t(`products.stands.${below === 0 ? 'none' : below === of ? 'all' : 'some'}`, { below, of, department })}</p>
    </section>
  );
}

interface Look {
  name: string;
  brand?: string;
  description: string;
  price?: string;
  photos: string[];
  /** The photo in view. */
  shown: number;
  onShow: (index: number) => void;
  /** `photo` is the place of the colour's own photo, or -1. */
  colors: { id: string; name: string; hex: string; photo: number }[];
  sizes: string[];
  tag?: string;
  /** The language it is shown in, where the shop has several. */
  language?: string;
  i18n: I18n;
}

/** The product being edited, as its page will show it. What is not filled in yet leaves its place empty. */
export function PieceStage({ name, brand, description, price, photos, shown, onShow, colors, sizes, tag, language, i18n: { t } }: Look) {
  const main = photos[shown];
  const blank = (width: string) => <span aria-hidden="true" class={`block h-3 rounded-full bg-on-surface/10 ${width}`} />;
  const show = (index: number) => (onShow(index), haptic(6));
  return (
    <Stage label={t('products.preview')} detail={language}>
      <div class="flex flex-col gap-3 rounded-[1.25rem] bg-surface p-3 text-on-surface shadow-(--shadow-level2) sm:max-lg:grid sm:max-lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:max-lg:gap-5">
        <div class="flex min-w-0 flex-col gap-2">
          <div class="relative grid aspect-[4/5] max-h-80 w-full place-items-center overflow-hidden rounded-2xl bg-surface-container">
            {main ? <img key={main} src={main} alt="" class="lux-settle absolute inset-0 size-full object-cover" /> : <Emblem id="piece" class="size-14 opacity-50" />}
            {tag && <span class="absolute top-2.5 left-2.5 animate-pop-in rounded-full bg-inverse-surface px-3 py-1 text-label-m font-medium text-inverse-on-surface">{tag}</span>}
          </div>
          {photos.length > 1 && (
            <div class="scroll-row flex gap-2 overflow-x-auto p-0.5">
              {photos.map((src, i) => (
                <button key={src || i} type="button" aria-pressed={i === shown} aria-label={t('products.edit.photo', { number: i + 1 })} onClick={() => show(i)} class="size-12 shrink-0 overflow-hidden rounded-xl ring-on-surface transition-shadow duration-(--duration-effects) aria-pressed:ring-2">
                  <img src={src} alt="" class="size-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </div>
        <div class="flex min-w-0 flex-col gap-2 px-1 pb-1">
          {brand ? <p class="truncate text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{brand}</p> : blank('w-16')}
          {name.trim() ? <p class="font-display text-title-l leading-snug wrap-break-word">{name}</p> : blank('w-3/4 h-5!')}
          {price ? <p class="font-display text-title-m lining-nums tabular-nums">{price}</p> : blank('w-20')}
          <div class="flex min-h-7 flex-wrap items-center gap-2 pt-1">
            {colors.length
              ? colors.map((c) => (
                  <button key={c.id} type="button" disabled={c.photo < 0} data-tooltip={c.name} aria-label={c.name} onClick={() => show(c.photo)} class="size-7 animate-pop-in rounded-full enabled:hover:scale-110">
                    <svg viewBox="0 0 20 20" class="size-full" aria-hidden="true">
                      <circle cx="10" cy="10" r="9.25" fill={c.hex} stroke="currentColor" stroke-opacity="0.35" />
                    </svg>
                  </button>
                ))
              : [0, 1, 2].map((i) => <span key={i} aria-hidden="true" class="size-7 rounded-full bg-on-surface/10" />)}
          </div>
          {sizes.length > 0 && <p class="text-label-l text-on-surface-variant">{sizes.join(' · ')}</p>}
          {description.trim() ? (
            <p class="line-clamp-4 text-body-m wrap-break-word text-on-surface-variant">
              {description.split('\n').map((x, i) => (
                <Fragment key={i}>
                  {i > 0 && <br />}
                  {x}
                </Fragment>
              ))}
            </p>
          ) : (
            <span class="flex flex-col gap-1.5 pt-1">
              {blank('w-full')}
              {blank('w-5/6')}
            </span>
          )}
        </div>
      </div>
    </Stage>
  );
}
