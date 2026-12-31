// One product on the shop's own pages: its price, whether it is on sale, and
// everything that was changed about it. Each change is in force once the API
// has it (src/lib/products.ts); texts and photos are edited in AdminPiece.tsx.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { priceNews } from '@/lib/alerts';
import type { I18n } from '@/lib/i18n';
import { abroad, moved, onItsWay, readPrice, rules, standing, surprising, toCheck, type ProductAction, type ProductChange, type ProductFacts, type ShopProduct } from '@/lib/products';
import { shop } from '@/lib/shop';
import { Field, haptic, Reveal, Switch } from './fields';
import { CostForm } from './CostForm';
import { PriceLadder, ShopWindow } from './product-visuals';
import ShareButton from './ShareButton';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { Button, Notice } from './ui';

export type Item = ProductFacts & ShopProduct;

const PANEL = 'flex flex-col gap-4 rounded-[1.25rem] border border-outline-variant/60 p-4 sm:p-5';
const LOG_ICONS = { cost: 'savings-outline-rounded', price: 'sell-outline-rounded', confirm: 'price-check-rounded', hide: 'visibility-off-outline-rounded', show: 'visibility-outline-rounded', add: 'add-rounded', edit: 'edit-note-rounded' } as const;

interface Props {
  item: Item;
  department: string;
  /** What the other products on sale in the department cost. */
  others: number[];
  i18n: I18n;
  act: (action: ProductAction) => Promise<ShopProduct>;
  /** They may see what the shop earns, and say what a piece costs it. */
  earns: boolean;
  onBack?: () => void;
  onEdit: () => void;
  /** Makes a draft of how it was in an earlier edition. */
  onRestore: (edition: number) => Promise<void>;
  /** The price and the cost being typed, kept while its page is closed; nothing once they are what is saved. */
  drafts: { price?: string; cost?: string };
  onDraft: (what: 'price' | 'cost', typed?: string) => void;
  /** The next one whose price is to be checked, while going through them. */
  next?: { name: string; go: () => void };
}

export function AdminProduct({ item, department, others, i18n, act, earns, onBack, onEdit, onRestore, drafts, onDraft, next }: Props) {
  const { t, intl, href, money, date } = i18n;
  const [restoring, setRestoring] = useState<number>();
  const cost = (price: number) => money(String(price), shop.currency);
  const [typed, setTyped] = useState(drafts.price ?? String(item.price));
  const [left, setLeft] = useState(false);
  const [shake, setShake] = useState(0);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState<ProductAction['do']>();
  const [done, setDone] = useState<ProductChange['what']>();
  const [error, setError] = useState('');
  const field = useRef<HTMLInputElement>(null);

  // Someone else's change replaces the price that was here, not one being typed.
  const saved = useRef(item.price);
  useEffect(() => {
    setTyped((now) => (readPrice(now) === saved.current ? String(item.price) : now));
    saved.current = item.price;
  }, [item.price]);

  const price = readPrice(typed);
  const draft = price !== undefined && price !== item.price;
  useEffect(() => onDraft('price', price === item.price ? undefined : typed), [typed, item.price]);
  const check = toCheck(item);
  const wrong = price === undefined && (left || shake > 0) ? t('products.price.wrong', { min: 1, max: new Intl.NumberFormat(intl).format(rules.maxPrice) }) : undefined;
  const news = priceNews(item.asked, price ?? item.price);
  const place = standing(price ?? item.price, others);

  const type = (value: string) => {
    setTyped(value);
    setSure(false);
    setDone(undefined);
    setError('');
  };
  const run = async (action: ProductAction) => {
    setBusy(action.do);
    setError('');
    setDone(undefined);
    try {
      const { changes } = await act(action);
      if (action.do === 'price') setTyped(String(action.price));
      setSure(false);
      setLeft(false);
      setDone(changes[0]?.what);
      haptic([10, 40, 10]);
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'auth.error.generic'));
      setSure(false);
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
    }
    setBusy(undefined);
  };
  const save = (certain = false) => {
    if (price === undefined) {
      setShake((n) => n + 1);
      haptic([30, 40, 30]);
      return field.current?.focus();
    }
    if (!draft && !check) return;
    if (!certain && surprising(item.price, price)) return setSure(true);
    void run({ do: 'price', id: item.id, price, was: item.price });
  };

  const percent = new Intl.NumberFormat(intl, { style: 'percent', signDisplay: 'always' });
  const status = done && (
    <div key={`${done}${item.changes[0]?.at}`} class="flex animate-rise-in flex-wrap items-center justify-between gap-3" role="status">
      <span class="flex items-center gap-2 text-body-m font-medium">
        <SvgIcon name="check-circle-rounded" class="size-5 shrink-0 text-brand" />
        {t(`products.done.${done}`)}
      </span>
      {next && (done === 'price' || done === 'confirm') && (
        <Button type="button" variant="tonal" class="max-w-full rounded-full" onClick={next.go}>
          <span class="truncate">{t('products.next', { name: next.name })}</span>
          <SvgIcon name="arrow-forward-rounded" class="size-5 shrink-0" />
        </Button>
      )}
    </div>
  );

  // A product that was just added has no page until the shop is built with it.
  const see = (item.built !== undefined || import.meta.env.DEV) && (
    <a href={href(`/products/${item.id}/`)} target="_blank" rel="noopener" data-ripple class="state-layer press-morph inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-outline-variant px-4 text-label-l font-medium whitespace-nowrap max-[23rem]:px-3.5">
      {t('products.see')}
      <SvgIcon name="open-in-new-rounded" class="size-4 max-[23rem]:hidden" />
    </a>
  );
  // A picture of it to post, unless customers cannot buy it.
  const links = (
    <span class="flex shrink-0 items-center gap-2">
      {see && !item.hidden && <ShareButton key={item.id} locale={i18n.locale} id={item.id} price={item.price} forShop />}
      {see}
    </span>
  );

  return (
    <article class={`@container flex min-w-0 animate-fade-in flex-col gap-4 ${onBack ? 'pt-3' : ''}`}>
      {onBack && (
        <div class="flex items-center justify-between gap-3">
          <button type="button" data-ripple onClick={onBack} class="state-layer press-morph -ml-2 inline-flex h-11 w-fit items-center gap-1.5 rounded-full pr-4 pl-2 text-label-l font-medium whitespace-nowrap max-[23rem]:pr-2">
            <SvgIcon name="arrow-back-rounded" class="size-5" />
            {t('products.back')}
          </button>
          {links}
        </div>
      )}
      <header class="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 px-1">
        <div class="flex min-w-0 flex-col gap-1">
          <p class="truncate text-label-m tracking-[0.2em] text-on-surface-variant uppercase">{[item.brandName, department].join(' · ')}</p>
          <h2 class="font-display text-headline-m leading-tight text-balance">{item.name}</h2>
        </div>
        {!onBack && links}
      </header>

      {error && <Notice tone="error">{error}</Notice>}

      <section class={`flex flex-wrap items-center justify-between gap-x-5 gap-y-3 rounded-[1.25rem] p-4 sm:px-5 ${item.draft ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container-low'}`}>
        <span class="flex min-w-0 flex-1 basis-56 items-center gap-3.5">
          <SvgIcon name={onItsWay(item) && !item.draft ? 'schedule-outline-rounded' : 'edit-note-rounded'} class="size-6 shrink-0" />
          <span class="flex min-w-0 flex-col gap-0.5">
            <span class="text-title-m font-medium">{t(item.draft ? 'products.draft' : onItsWay(item) ? 'products.onItsWay' : 'products.texts')}</span>
            <span class={`text-body-m ${item.draft ? '' : 'text-on-surface-variant'}`}>{item.draft ? t('products.draft.text', { name: item.draft.by, date: date(item.draft.at, true) }) : t(onItsWay(item) ? 'products.onItsWay.text' : 'products.texts.text')}</span>
          </span>
        </span>
        <Button type="button" variant={item.draft ? 'inverse' : 'tonal'} class="rounded-full max-sm:w-full" onClick={onEdit}>
          {t(item.draft ? 'products.draft.go' : 'common.edit')}
        </Button>
      </section>

      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @3xl:grid-cols-[minmax(0,1fr)_18rem] @3xl:grid-rows-[auto_1fr] @3xl:gap-x-5">
        <div class="@3xl:col-start-2 @3xl:row-start-1">
          <ShopWindow image={item.image} price={cost(price ?? item.price)} was={draft ? cost(item.price) : undefined} hidden={!!item.hidden} i18n={i18n} />
        </div>
        <div class="flex min-w-0 flex-col gap-4 @3xl:col-start-1 @3xl:row-span-2 @3xl:row-start-1">
          <form
            class={PANEL}
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <Field
              label={t('products.price')}
              value={typed}
              onInput={type}
              onBlur={() => setLeft(true)}
              inputRef={field}
              inputMode="numeric"
              autoComplete="off"
              maxLength={16}
              shake={shake}
              error={wrong}
              hint={t(check ? 'products.price.checkHint' : 'products.price.hint')}
              trailing={<span class="pr-3.5 text-label-l text-on-surface-variant">{shop.currency}</span>}
            />
            <div class="flex flex-wrap gap-2" role="group" aria-label={t('products.price.steps')}>
              {rules.steps.map((step) => {
                const to = moved(item.price, step);
                return (
                  to && (
                    <button key={step} type="button" data-ripple data-tooltip={cost(to)} aria-pressed={price === to} onClick={() => (type(String(to)), haptic(6))} class="state-layer press-morph h-10 min-w-14 flex-1 rounded-full border border-outline-variant px-3 text-label-l font-medium whitespace-nowrap tabular-nums transition-colors duration-(--duration-effects) aria-pressed:border-inverse-surface aria-pressed:bg-inverse-surface aria-pressed:text-inverse-on-surface">
                      {percent.format(step / 100)}
                    </button>
                  )
                );
              })}
            </div>
            {news.people > 0 && (
              <div class={`flex animate-rise-in flex-wrap items-center gap-x-4 gap-y-2.5 rounded-2xl p-3.5 transition-colors duration-(--duration-effects) ${news.told ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container-low'}`}>
                <SvgIcon key={String(news.told > 0)} name={news.told ? 'notifications-active-rounded' : 'notifications-outline-rounded'} class={`size-6 shrink-0 ${news.told ? 'lux-bell' : 'text-brand'}`} />
                <p class="min-w-0 flex-1 basis-44 text-body-m" aria-live="polite">
                  {t('products.asked', { count: news.people })} {news.told ? t('products.asked.told', { count: news.told, price: cost(price ?? item.price) }) : t('products.asked.from', { price: cost(news.from) })}
                </p>
                {!news.told && news.from > 0 && (
                  <button type="button" data-ripple onClick={() => (type(String(news.from)), haptic(6))} class="state-layer press-morph h-10 rounded-full border border-outline-variant px-4 text-label-l font-medium whitespace-nowrap tabular-nums">
                    {t('products.asked.try', { price: cost(news.from) })}
                  </button>
                )}
              </div>
            )}
            <div class="-mt-4">
              <Reveal open={(draft || check) && !sure}>
                <div class="flex pt-4 flex-wrap items-center justify-end gap-2">
                  {draft && (
                    <Button type="button" variant="text" class="rounded-full" onClick={() => type(String(item.price))}>
                      {t('products.price.undo', { price: cost(item.price) })}
                    </Button>
                  )}
                  <Button type="submit" variant="inverse" class="rounded-full" busy={busy === 'price'}>
                    {draft ? t('products.price.save', { price: cost(price) }) : t('products.price.right')}
                  </Button>
                </div>
              </Reveal>
              <Reveal open={sure}>
                <div class="mt-4 flex flex-col gap-3 rounded-2xl bg-surface-container p-4" role="alert">
                  <p class="text-body-l font-medium">{price !== undefined && t('products.price.sure', { now: cost(price), was: cost(item.price) })}</p>
                  <span class="flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="text" class="rounded-full" onClick={() => setSure(false)}>
                      {t('products.price.no')}
                    </Button>
                    <Button type="button" variant="inverse" class="rounded-full" busy={busy === 'price'} onClick={() => save(true)}>
                      {t('products.price.yes')}
                    </Button>
                  </span>
                </div>
              </Reveal>
            </div>
            {(done === 'price' || done === 'confirm') && status}
          </form>

          {earns && (
            <section class={PANEL}>
              <div class="flex flex-col gap-1">
                <h3 class="text-title-m font-medium">{t('cost.title')}</h3>
                <p class="text-body-m text-on-surface-variant">{t('cost.text')}</p>
              </div>
              <CostForm id={item.id} price={price ?? item.price} cost={item.cost} i18n={i18n} act={act} draft={drafts.cost} onDraft={(typed) => onDraft('cost', typed)} />
            </section>
          )}

          <section class={PANEL}>
            <div class="flex items-center justify-between gap-5">
              <div class="flex min-w-0 flex-col gap-1">
                <h3 class="text-title-m font-medium">{t('products.sale')}</h3>
                <p id="sale-text" class="text-body-m text-on-surface-variant">
                  {t(item.hidden ? 'products.sale.off' : 'products.sale.on')}
                </p>
              </div>
              <Switch checked={!item.hidden} describedBy="sale-text" label={t('products.sale')} onChange={(on) => busy || void run({ do: on ? 'show' : 'hide', id: item.id })} />
            </div>
            {(done === 'hide' || done === 'show') && status}
          </section>

          <section class="flex flex-col gap-3">
            <h3 class={`${LABEL} px-1 pt-1 text-on-surface-variant`}>{t('products.history')}</h3>
            {item.changes.length === 0 && <p class="rounded-[1.25rem] border border-dashed border-outline-variant p-4 text-body-m text-on-surface-variant sm:p-5">{t('products.history.none')}</p>}
            <ol class="flex flex-col gap-2.5">
              {item.changes.map((c, i) => (
                <li key={c.at} class="flex animate-rise-in flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-outline-variant/60 p-3.5" style={{ animationDelay: `${Math.min(i, 6) * 40}ms` }}>
                  <span class="grid size-10 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
                    <SvgIcon name={LOG_ICONS[c.what]} class="size-5" />
                  </span>
                  <span class="flex min-w-0 flex-1 basis-40 flex-col">
                    <span class="text-body-l tabular-nums">{t(c.what === 'cost' && !c.was ? 'products.log.cost.first' : `products.log.${c.what}`, { was: c.was ? cost(c.was) : '', now: c.now ? cost(c.now) : '', what: new Intl.ListFormat(intl).format((c.fields ?? []).map((f) => t(`products.log.field.${f}`))) })}</span>
                    <span class="text-label-m text-on-surface-variant">
                      {t('admin.by', { name: c.by })} · {date(c.at, true)}
                    </span>
                  </span>
                  {c.what === 'edit' && !!c.edition && !item.draft && (
                    <button
                      type="button"
                      data-ripple
                      disabled={restoring !== undefined}
                      class="state-layer press-morph inline-flex h-10 items-center gap-1.5 rounded-full pr-4 pl-3 text-label-l font-medium max-sm:ml-11 disabled:opacity-60"
                      onClick={async () => {
                        setRestoring(c.edition);
                        await onRestore(c.edition! - 1).catch((e: unknown) => setError(t(e instanceof AccountError ? e.key : 'auth.error.generic')));
                        setRestoring(undefined);
                      }}
                    >
                      <SvgIcon name="undo-rounded" class="size-5" />
                      {t('products.log.restore')}
                    </button>
                  )}
                  {c.what !== 'cost' && c.was !== undefined && c.was !== item.price && (
                    <button
                      type="button"
                      data-ripple
                      class="state-layer press-morph inline-flex h-10 items-center gap-1.5 rounded-full pr-4 pl-3 text-label-l font-medium whitespace-nowrap max-sm:ml-11"
                      onClick={() => {
                        type(String(c.was));
                        haptic(6);
                        field.current?.focus({ preventScroll: true });
                        field.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
                      }}
                    >
                      <SvgIcon name="undo-rounded" class="size-5" />
                      {t('products.log.back', { price: cost(c.was) })}
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </section>
        </div>
        <div class="flex min-w-0 flex-col gap-4 @3xl:col-start-2">
          {place && <PriceLadder place={place} department={department} i18n={i18n} />}

          <section class={PANEL}>
            <h3 class={`${LABEL} text-on-surface-variant`} data-tooltip={t('products.abroadTip')}>
              {t('products.abroad')}
            </h3>
            <ul class="flex flex-wrap gap-x-8 gap-y-3">
              {abroad(price ?? item.price).map((x) => (
                <li key={x.currency} class="flex flex-col">
                  <span class="font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{money(String(x.price), x.currency)}</span>
                  <span class="text-label-m text-on-surface-variant">{i18n.country(x.country)}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </article>
  );
}
