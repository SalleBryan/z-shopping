// A product as a picture with its price, made here to be sent in a chat or
// posted as a status. Opened by ShareButton.tsx, on the product's page and on
// the shop's own pages. The data is in src/data/share-card.json, what goes
// where on the picture in src/lib/share-card.ts.
import { useStore } from '@nanostores/preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { isSoldOut } from '@/lib/inventory';
import { cardFile, cardFormats, cardLooks, cardQuality, type CardFacts } from '@/lib/share-card';
import { drawCard } from '@/lib/share-card-draw';
import { shop } from '@/lib/shop';
import { whatsApp } from '@/lib/whatsapp';
import { $offers } from '@/stores/offers';
import { haptic, LoadingIndicator, Reveal } from './fields';
import { Sheet } from './sheet';
import { SvgIcon } from './SvgIcon';
import { Button, Segments, ToolButton, useDone } from './ui';
import { useStock } from './use-stock';

export interface ShareCardProps {
  id: string;
  /** The price it was built with. */
  price: number;
  /** The colour being looked at, whose photo comes first. */
  color?: string;
  /** Opened by the shop, whose customers pay in its own currency. */
  forShop?: boolean;
  i18n: I18n;
  onClose: () => void;
}

/** Where the shop is: its address on the web while it is only being tried out on this computer. */
const base = () => (import.meta.env.DEV ? shop.url : location.origin);
const TILE = 'press-morph relative grid size-11 shrink-0 place-items-center overflow-clip rounded-xl ring-offset-2 ring-offset-sand transition-shadow duration-(--duration-effects) aria-checked:ring-2 aria-checked:ring-on-surface';

export default function ShareCard({ id, price: built, color, forShop = false, i18n, onClose }: ShareCardProps) {
  const { t, l, href } = i18n;
  const [facts, setFacts] = useState<CardFacts>();
  const [format, setFormat] = useState(cardFormats[0]!);
  const [look, setLook] = useState(cardLooks[0]!);
  const [photo, setPhoto] = useState(0);
  const [state, setState] = useState<'drawing' | 'ready' | 'failed'>('drawing');
  const [tries, setTries] = useState(0);
  const [saved, setSaved] = useState(false);
  const [done, flash] = useDone();
  // Made as soon as it is drawn: a phone lets a picture be sent only right after a touch.
  const [file, setFile] = useState<File>();
  // And shown as the picture it is, so a long press on it keeps it like any other.
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const made = file && URL.createObjectURL(file);
    setUrl(made);
    return () => made && URL.revokeObjectURL(made);
  }, [file]);
  const canvas = useRef<HTMLCanvasElement>(null);

  const amount = useStore($offers)[id]?.price ?? built;
  const price = forShop ? i18n.money(String(amount), shop.currency) : i18n.price(amount);
  const [stock] = useStock({}, [id]);
  const gone = !!facts && isSoldOut(stock[id], facts.colors, facts.sizes);
  const link = `${base()}${href(`/products/${id}/`)}`;
  const name = facts ? l(facts.name) : '';
  const canSend = !!file && !!navigator.canShare?.({ files: [file] });

  useEffect(() => {
    let left = false;
    fetch(`/share/${id}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<CardFacts>) : Promise.reject(new Error(String(r.status)))))
      .then((all) => {
        if (left) return;
        const own = all.photos.findIndex((p) => p.color === color);
        if (color && own > 0) setPhoto(own);
        setFacts(all);
      })
      .catch(() => !left && setState('failed'));
    return () => void (left = true);
  }, [tries]);

  useEffect(() => {
    const at = canvas.current;
    if (!facts || !at) return;
    let left = false;
    setState('drawing');
    setSaved(false);
    setFile(undefined);
    const special = gone ? t('product.soldOut') : facts.tag && t(`tag.${facts.tag}`);
    const words = {
      shop: shop.wordmark ?? shop.name,
      kicker: [l(facts.kicker), special].filter(Boolean).join(' · '),
      name: l(facts.name),
      price,
      note: t('share.price', { date: i18n.date(new Date().toISOString()) }),
      address: new URL(link).host,
    };
    drawCard(at, { format, look, words, photo: facts.photos[photo]!.src, link }, () => !left)
      .then((drawn) => {
        if (!drawn || left) return;
        setState('ready');
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) at.animate([{ opacity: 0.3, scale: 0.97 }, { opacity: 1, scale: 1 }], { duration: 500, easing: 'cubic-bezier(.38,1.21,.22,1)' });
        at.toBlob((blob) => blob && !left && setFile(new File([blob], cardFile(id, format), { type: blob.type })), 'image/jpeg', cardQuality);
      })
      .catch(() => !left && setState('failed'));
    return () => void (left = true);
  }, [facts, format, look, photo, price, gone, tries]);

  const save = () => {
    if (!file || !url) return;
    Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
    setSaved(true);
    flash();
    haptic([10, 40, 10]);
  };
  const send = async () => {
    haptic(8);
    // Closing the phone's own sheet is not a failure.
    await navigator.share({ files: [file!], text: t('share.message', { name, price, link }) }).catch(() => undefined);
  };
  const pick = (what: () => void) => (what(), haptic(6));
  const failed = state === 'failed';

  return (
    <Sheet
      titleId="share-title"
      i18n={i18n}
      onClose={onClose}
      head={
        <h2 id="share-title" class="font-display text-headline-s leading-tight">
          {t(forShop ? 'share.title.shop' : 'share.title')}
        </h2>
      }
      foot={() => (
        <div class="flex items-center gap-2">
          {failed ? (
            <Button type="button" variant="inverse" class="min-w-0 flex-1 rounded-full" onClick={() => (setState('drawing'), setTries((n) => n + 1))}>
              <SvgIcon name="replay-rounded" class="size-5 shrink-0" />
              {t('share.again')}
            </Button>
          ) : (
            <Button type="button" variant="inverse" class="min-w-0 flex-1 rounded-full px-4! whitespace-nowrap" disabled={!file} done={done && !canSend} onClick={canSend ? send : save}>
              <SvgIcon name={canSend ? 'ios-share-rounded' : 'download-rounded'} class="size-5 shrink-0 max-[23rem]:hidden" />
              {t(canSend ? 'share.send' : 'share.save')}
            </Button>
          )}
          {canSend && <ToolButton icon="download-rounded" label={t('share.save')} doneLabel={t('share.saved')} onClick={save} />}
          <ToolButton icon="content-copy-outline-rounded" label={t('admin.copyLink')} doneLabel={t('admin.copied')} onClick={() => navigator.clipboard?.writeText(link)} />
          <a
            href={whatsApp(t('share.message', { name: name || shop.name, price, link }))}
            target="_blank"
            rel="noopener noreferrer"
            data-ripple
            aria-label={t('share.link')}
            data-tooltip={t('share.link')}
            class="state-layer press-morph grid size-10 shrink-0 place-items-center rounded-full border border-outline-variant text-on-surface transition-[border-color,translate] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) hover:-translate-y-0.5 hover:border-outline"
          >
            <SvgIcon name="whatsapp" class="size-5" />
          </a>
        </div>
      )}
    >
      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pt-1 pb-5 md:px-6">
        <div class="lux-banner relative isolate flex h-[min(24rem,46dvh)] shrink-0 items-center justify-center gap-3 overflow-clip rounded-[1.25rem] p-4 md:h-[min(34rem,52dvh)] md:gap-4" aria-busy={state === 'drawing'}>
          <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
          {failed ? (
            <div class="flex max-w-xs animate-rise-in flex-col items-center gap-1.5 text-center" role="alert">
              <SvgIcon name="image-outline-rounded" class="mb-1 size-9 text-brand" />
              <p class="font-display text-title-l">{t('share.failed.title')}</p>
              <p class="text-body-m text-on-surface-variant">{t('share.failed.text')}</p>
            </div>
          ) : (
            <>
              {facts && facts.photos.length > 1 ? (
                <div role="radiogroup" aria-label={t('share.photo')} class="-m-1 flex max-h-full scroll-row flex-col gap-2.5 self-center overflow-y-auto p-1">
                  {facts.photos.map((p, i) => (
                    <button key={p.src} type="button" role="radio" aria-checked={i === photo} aria-label={l(p.alt) || t('share.photo.number', { number: i + 1 })} data-ripple onClick={() => pick(() => setPhoto(i))} class={TILE}>
                      <img src={p.thumb} alt="" width={44} height={44} class="size-full object-cover" />
                    </button>
                  ))}
                </div>
              ) : (
                <span class="w-11 shrink-0" />
              )}
              <div class="@container-size grid h-full min-w-0 flex-1 place-items-center">
                <div
                  class="relative overflow-clip rounded-xl bg-surface-container-high shadow-[0_22px_44px_-20px_rgb(0_0_0/0.6)] ring-1 ring-brand/30 transition-[width,height] duration-(--duration-spatial) ease-(--ease-spatial) motion-reduce:transition-none"
                  style={{ width: `min(100cqw, 100cqh * ${format.width / format.height})`, height: `min(100cqh, 100cqw * ${format.height / format.width})` }}
                >
                  <canvas ref={canvas} aria-hidden="true" class={`block size-full object-cover transition-opacity duration-(--duration-effects) ${state === 'ready' ? '' : 'opacity-60'} ${facts ? '' : 'invisible'}`} />
                  {state === 'ready' && url && <img src={url} alt={t('share.preview', { name, price })} class="absolute inset-0 size-full animate-fade-in object-cover" />}
                  {state === 'ready' && <span key={`${format.id}${look.id}${photo}`} aria-hidden="true" class="lux-sheen z-auto!" />}
                  {state === 'drawing' && (
                    <span class="absolute inset-0 grid place-items-center text-brand">
                      <LoadingIndicator class="size-12" label={t('share.drawing')} />
                    </span>
                  )}
                </div>
              </div>
              <div role="radiogroup" aria-label={t('share.look')} class="-m-1 flex shrink-0 flex-col gap-2.5 self-center p-1">
                {cardLooks.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    role="radio"
                    aria-checked={x === look}
                    aria-label={t(`share.look.${x.id}`)}
                    data-tooltip={t(`share.look.${x.id}`)}
                    data-ripple
                    onClick={() => pick(() => setLook(x))}
                    class={`${TILE} ${x.dark ? 'scheme-dark bg-linear-160 from-(--panel-1) to-(--panel-3)' : 'scheme-light bg-linear-160 from-(--md-surface) from-40% to-(--brand-sand)'}`}
                  >
                    {x.full && facts ? <img src={facts.photos[photo]!.thumb} alt="" class="absolute inset-0 size-full object-cover" /> : <span aria-hidden="true" class={`h-6 w-4.5 rounded-t-full rounded-b-sm border-[1.5px] ${x.dark ? 'border-(--panel-chart-1)' : 'border-brand'}`} />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {!failed && (
          <>
            <div class="-mb-4">
              <Reveal open={saved}>
                <p class="mb-4 flex items-center gap-2 text-body-m font-medium" role="status">
                  <SvgIcon name="check-circle-rounded" class="size-5 shrink-0 text-brand" />
                  {t('share.saved.hint')}
                </p>
              </Reveal>
            </div>
            <div class="flex flex-col items-center gap-2 text-center">
              <Segments label={t('share.format')} value={format.id} options={cardFormats.map((f) => ({ id: f.id, label: t(`share.format.${f.id}`) }))} onChange={(to) => setFormat(cardFormats.find((f) => f.id === to)!)} />
              <p key={format.id} class="animate-fade-in px-1 text-body-m text-on-surface-variant">
                {t(`share.format.${format.id}.hint`)}
              </p>
            </div>
            {gone && (
              <p class="flex animate-rise-in items-start gap-2.5 rounded-2xl bg-secondary-container p-3.5 text-body-m text-on-secondary-container" role="status">
                <SvgIcon name="info-outline-rounded" class="size-5 shrink-0" />
                {t('share.gone')}
              </p>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
