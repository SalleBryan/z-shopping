// The Products page's pictures: the product in the shop's window, with its
// price on a tag that swings and turns over as the price changes, behind a
// shutter while it is off sale; and where a price stands among the others of
// its department. The looks are in global.css ("The shop's window").
import type { I18n } from '@/lib/i18n';
import type { standing } from '@/lib/products';
import { Emblem, LABEL, Stage } from './stage';

/** `was` is on the tag, struck through, while `price` is not saved yet. */
export function ShopWindow({ image, price, was, hidden, i18n: { t } }: { image: string; price: string; was?: string; hidden: boolean; i18n: I18n }) {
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
