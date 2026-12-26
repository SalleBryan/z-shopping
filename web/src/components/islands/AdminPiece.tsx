// Adds a product, or edits its texts, photos, colours, sizes and measurements, in five short
// steps with a picture of how it will look. Each change is kept in a draft that
// only the staff see (src/lib/piece-draft.ts); the last step publishes it.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import type { ConsoleBackend } from '@/lib/console';
import { createI18n, LOCALES, type I18n } from '@/lib/i18n';
import { tidyMeasures } from '@/lib/measures';
import { readyPhoto } from '@/lib/photo-file';
import { changedIn, emptyPiece, furthest, inDepartment, limits, longEnough, missing, movedTo, newShade, palette, photoKey, sizesFor, tidy, untouched, withSize, STEP_OF, STEPS, words, type Department, type Lack, type Opened, type Photo, type Piece, type PieceField, type Shade, type Step } from '@/lib/piece-draft';
import { readPrice, rules } from '@/lib/products';
import { same } from '@/lib/same';
import { shop } from '@/lib/shop';
import { Field, haptic, LoadingIndicator, Reveal, Switch } from './fields';
import { SelectField } from './picker';
import { MeasuresStep } from './piece-measures';
import { PieceStage } from './product-visuals';
import { Seal } from './settings-visuals';
import { ShadePicker } from './shade-picker';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { AskFirst, Button, Notice, Spinner, StepBack, StepNext, Steps, ToolButton } from './ui';

const PANEL = 'flex min-w-0 flex-col gap-4 rounded-[1.25rem] border border-outline-variant/60 p-4 sm:p-5';
const CHIP = 'state-layer press-morph inline-flex h-11 items-center justify-center gap-2 rounded-full border border-outline-variant text-label-l font-medium whitespace-nowrap transition-[background-color,border-color,color] duration-(--duration-effects) aria-pressed:border-inverse-surface aria-pressed:bg-inverse-surface aria-pressed:text-inverse-on-surface';
/** How long after the last change it is kept. */
const PAUSE = 900;
export type { Step };

const swatch = (hex: string, class_ = 'size-5') => (
  <svg viewBox="0 0 20 20" class={`${class_} shrink-0`} aria-hidden="true">
    <circle cx="10" cy="10" r="9.25" fill={hex} stroke="currentColor" stroke-opacity="0.35" />
  </svg>
);

/** A photo on its way: shown at once, and used once it arrived. */
interface Sending {
  key: string;
  url: string;
  error?: string;
  /** No use in sending it again. */
  lost?: boolean;
  file: File;
}

interface Part {
  piece: Piece;
  edit: (change: (p: Piece) => Piece) => void;
  /** Goes up when publishing finds something missing, to point at it. */
  asked: number;
  lacks: Lack[];
  i18n: I18n;
}

function PhotosStep({ piece, edit, asked, lacks, i18n, see, sending, small, onFiles, onAgain, onDrop }: Part & { see: (p: Photo) => string | undefined; sending: Sending[]; small: Set<string>; onFiles: (files: File[]) => void; onAgain: (s: Sending) => void; onDrop: (key: string) => void }) {
  const { t, l } = i18n;
  const [picked, setPicked] = useState<string>();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { images } = piece;
  const at = images.findIndex((i) => photoKey(i) === picked);
  const chosen = images[at];
  const full = images.length + sending.length >= limits.photosMost;
  const move = (to: number) => (edit((p) => ({ ...p, images: movedTo(p.images, at, to) })), haptic(6));
  const files = (list: FileList | null | undefined) => list?.length && onFiles([...list]);
  const tile = 'relative block aspect-[4/5] w-full overflow-hidden rounded-[1.25rem] bg-surface-container';
  return (
    <section
      class={`${PANEL} transition-colors duration-(--duration-effects) ${over ? 'border-brand bg-surface-container-low' : ''}`}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        files(e.dataTransfer?.files);
      }}
    >
      <div class="flex flex-col gap-1">
        <h3 class="font-display text-headline-s">{t('products.edit.photos')}</h3>
        <p class="text-body-m text-on-surface-variant">{t('products.edit.photosText', { most: limits.photosMost })}</p>
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        class="sr-only"
        tabIndex={-1}
        aria-label={t('products.edit.addPhotos')}
        onChange={(e) => {
          files(e.currentTarget.files);
          e.currentTarget.value = '';
        }}
      />
      <ul class="grid grid-cols-2 gap-3 @md:grid-cols-3 @2xl:grid-cols-4">
        {images.map((image, i) => {
          const key = photoKey(image);
          const color = piece.colors.find((c) => c.id === image.color);
          return (
            <li key={key} class="animate-rise-in">
              <button
                type="button"
                data-ripple
                aria-pressed={picked === key}
                aria-label={t('products.edit.photo', { number: i + 1 })}
                onClick={() => (setPicked(picked === key ? undefined : key), haptic(6))}
                class={`${tile} state-layer press-morph ring-offset-2 ring-offset-surface transition-shadow duration-(--duration-effects) ${picked === key ? 'ring-2 ring-on-surface' : ''}`}
              >
                <img src={see(image)} alt="" class="size-full object-cover" />
                {i === 0 && <span class="absolute top-2 left-2 rounded-full bg-surface/90 px-2.5 py-1 text-label-m font-medium">{t('products.edit.first')}</span>}
                {color && <span class="absolute right-2 bottom-2 rounded-full bg-surface p-0.5 text-on-surface">{swatch(color.hex)}</span>}
                {small.has(key) && (
                  <span class="absolute bottom-2 left-2 grid size-8 place-items-center rounded-full bg-surface text-error">
                    <SvgIcon name="error-outline-rounded" class="size-5" />
                    <span class="sr-only">{t('products.edit.small')}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
        {sending.map((s) => (
          <li key={s.key} class={`${tile} animate-rise-in`}>
            <img src={s.url} alt="" class={`size-full object-cover ${s.error ? 'opacity-30' : 'opacity-60'}`} />
            <span class="absolute inset-0 grid place-content-center justify-items-center gap-2 p-3 text-center" role="status">
              {s.error ? (
                <>
                  <span class="text-body-m font-medium">{s.error}</span>
                  <span class="flex gap-2">
                    {!s.lost && <span class="rounded-full bg-surface"><ToolButton icon="replay-rounded" label={t('courier.retry')} onClick={() => onAgain(s)} /></span>}
                    <span class="rounded-full bg-surface"><ToolButton icon="close-rounded" label={t('products.edit.remove')} onClick={() => onDrop(s.key)} /></span>
                  </span>
                </>
              ) : (
                <LoadingIndicator class="size-10" label={t('products.edit.sending')} />
              )}
            </span>
          </li>
        ))}
        {!full && (
          <li>
            <button type="button" data-ripple onClick={() => input.current?.click()} class={`${tile} state-layer press-morph border border-dashed bg-transparent! ${asked && lacks.includes('images') ? 'border-error text-error' : 'border-outline'}`}>
              <span class="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center text-label-l font-medium">
                <SvgIcon name="add-photo-alternate-outline-rounded" class="size-8" />
                {t('products.edit.addPhotos')}
              </span>
            </button>
          </li>
        )}
      </ul>
      <div class="-mt-4">
        <Reveal open={asked > 0 && lacks.includes('images') && !sending.length}>
          <p class="pt-3 text-body-m text-error" role={asked && lacks.includes('images') ? 'alert' : undefined}>{t('products.edit.pickPhoto')}</p>
        </Reveal>
      </div>
      <div class="-mt-4"><Reveal open={!!chosen}>
        {chosen && (
          <div class="mt-4 flex flex-col gap-3 rounded-2xl bg-surface-container-low p-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <h4 class="text-title-m font-medium">{t('products.edit.photo', { number: at + 1 })}</h4>
              <span class="flex gap-2">
                {at > 1 && <ToolButton icon="first-page-rounded" label={t('products.edit.makeFirst')} onClick={() => move(0)} />}
                {at > 0 && <ToolButton icon="arrow-back-rounded" label={t(at === 1 ? 'products.edit.makeFirst' : 'products.edit.earlier')} onClick={() => move(at - 1)} />}
                {at < images.length - 1 && <ToolButton icon="arrow-forward-rounded" label={t('products.edit.later')} onClick={() => move(at + 1)} />}
                <ToolButton icon="delete-outline-rounded" label={t('products.edit.remove')} onClick={() => (edit((p) => ({ ...p, images: p.images.filter((_, n) => n !== at) })), setPicked(undefined))} />
              </span>
            </div>
            {small.has(photoKey(chosen)) && <p class="text-body-m text-error">{t('products.edit.smallText')}</p>}
            {piece.colors.length > 1 && (
              <div class="flex flex-col gap-2" role="group" aria-label={t('products.edit.photoColor')}>
                <p class="text-body-m text-on-surface-variant">{t('products.edit.photoColor')}</p>
                <span class="flex flex-wrap gap-2">
                  {piece.colors.map((c) => (
                    <button key={c.id} type="button" data-ripple aria-pressed={chosen.color === c.id} class={`${CHIP} pr-4 pl-3`} onClick={() => edit((p) => ({ ...p, images: p.images.map((x, n) => (n === at ? { ...x, color: x.color === c.id ? undefined : c.id } : x)) }))}>
                      {swatch(c.hex)}
                      {l(c.label)}
                    </button>
                  ))}
                </span>
              </div>
            )}
          </div>
        )}
      </Reveal></div>
    </section>
  );
}

function TextsStep({ piece, edit, asked, lacks, i18n, brands, departments, taken, onLanguage }: Part & { taken: Set<string>; brands: { id: string; label: string }[]; departments: Department[]; onLanguage: (id: string) => void }) {
  const { t, intl } = i18n;
  const language = new Intl.DisplayNames([intl], { type: 'language' });
  const [left, setLeft] = useState<string[]>([]);
  const wrong = (field: Lack, id = '') => (asked > 0 || left.includes(field + id)) && lacks.includes(field);
  const leave = (field: Lack, id = '') => setLeft((now) => [...now, field + id]);
  const kinds = departments.find((d) => d.id === piece.category)?.kinds ?? [];
  const text = (field: 'name' | 'description', id: string) => {
    const value = piece[field][id] ?? '';
    const max = limits[field];
    const good = longEnough(field, value);
    const bad = !good && wrong(field, id);
    const twice = field === 'name' && good && taken.has(value.trim().toLocaleLowerCase(intl));
    // Many names are the same in every language.
    const other = field === 'name' && !value.trim() ? LOCALES.find((x) => piece.name[x.id]?.trim()) : undefined;
    return (
      <div key={id} class="flex flex-col gap-1" onFocusCapture={() => onLanguage(id)}>
        <Field
          multiline={field === 'description'}
          label={LOCALES.length > 1 ? t('settings.inLanguage', { what: t(`products.field.${field}`), language: language.of(id) ?? id }) : t(`products.field.${field}`)}
          value={value}
          maxLength={max}
          autoComplete="off"
          hint={twice ? t('products.edit.twice') : value.length > max * 0.8 ? t('settings.length', { count: value.length, max }) : undefined}
          error={bad ? (value.trim() ? t('products.edit.short', { least: limits[`${field}Least`], count: value.trim().length }) : t('products.edit.write')) : undefined}
          valid={good}
          required
          shake={bad ? asked : 0}
          onInput={(v) => edit((p) => ({ ...p, [field]: { ...p[field], [id]: v } }))}
          onBlur={() => leave(field, id)}
        />
        <Reveal open={!!other}>
          {other && (
            <button type="button" data-ripple class="state-layer press-morph ml-1 inline-flex h-10 max-w-full items-center rounded-full px-3 text-label-l font-medium" onClick={() => (edit((p) => ({ ...p, name: { ...p.name, [id]: p.name[other.id]! } })), haptic(6))}>
              <span class="truncate underline underline-offset-4">{t('products.edit.sameName', { name: piece.name[other.id]!.trim() })}</span>
            </button>
          )}
        </Reveal>
      </div>
    );
  };
  return (
    <>
      <section class={PANEL}>
        <h3 class="font-display text-headline-s">{t('products.edit.name')}</h3>
        <div class="grid gap-3 @xl:grid-cols-2">{LOCALES.map(({ id }) => text('name', id))}</div>
        <div class="grid gap-3 pt-1 @md:grid-cols-2 @2xl:grid-cols-3">
          <SelectField
            id="piece-department"
            i18n={i18n}
            required
            label={t('products.field.category')}
            value={piece.category}
            placeholder={t('products.edit.choose')}
            options={departments.map((d) => ({ value: d.id, label: d.label }))}
            error={wrong('category') ? t('products.edit.pick') : undefined}
            shake={wrong('category') ? asked : 0}
            onBlur={() => leave('category')}
            onChange={(v) => edit((p) => inDepartment(p, v))}
          />
          <SelectField
            id="piece-kind"
            i18n={i18n}
            required
            disabled={!kinds.length}
            label={t('products.field.subcategory')}
            value={piece.subcategory}
            placeholder={t(kinds.length ? 'products.edit.choose' : 'products.edit.departmentFirst')}
            options={kinds.map((k) => ({ value: k.id, label: k.label }))}
            error={wrong('subcategory') ? t('products.edit.pick') : undefined}
            shake={wrong('subcategory') ? asked : 0}
            onBlur={() => leave('subcategory')}
            onChange={(v) => edit((p) => ({ ...p, subcategory: v }))}
          />
          <SelectField
            id="piece-brand"
            i18n={i18n}
            required
            label={t('products.field.brand')}
            value={piece.brand}
            placeholder={t('products.edit.choose')}
            options={brands.map((b) => ({ value: b.id, label: b.label }))}
            error={wrong('brand') ? t('products.edit.pick') : undefined}
            shake={wrong('brand') ? asked : 0}
            onBlur={() => leave('brand')}
            onChange={(v) => edit((p) => ({ ...p, brand: v }))}
          />
        </div>
      </section>
      <section class={PANEL}>
        <h3 class="font-display text-headline-s">{t('products.edit.description')}</h3>
        <p class="-mt-3 text-body-m text-on-surface-variant">{t('products.edit.descriptionText')}</p>
        {LOCALES.map(({ id }) => text('description', id))}
      </section>
      {limits.tags.map((tag) => (
        <section key={tag} class={`${PANEL} flex-row! items-center justify-between`}>
          <div class="flex min-w-0 flex-col gap-1">
            <h3 class="text-title-m font-medium">{t(`products.edit.tag.${tag}`)}</h3>
            <p id={`tag-${tag}`} class="text-body-m text-on-surface-variant">{t(`products.edit.tag.${tag}Text`)}</p>
          </div>
          <Switch checked={piece.tag === tag} describedBy={`tag-${tag}`} label={t(`products.edit.tag.${tag}`)} onChange={(on) => edit((p) => ({ ...p, tag: on ? tag : '' }))} />
        </section>
      ))}
    </>
  );
}

function OwnColour({ others, i18n, onAdd, onClose }: { others: Shade[]; i18n: I18n; onAdd: (c: Shade) => void; onClose: () => void }) {
  const { t, intl } = i18n;
  const language = new Intl.DisplayNames([intl], { type: 'language' });
  const [label, setLabel] = useState(words());
  const [hex, setHex] = useState('#8a6f5a');
  const [asked, setAsked] = useState(0);
  const add = () => {
    if (LOCALES.some(({ id }) => !label[id]?.trim())) return setAsked((n) => n + 1), haptic([30, 40, 30]);
    onAdd(newShade(label, hex, others));
  };
  return (
    <div class="flex animate-rise-in flex-col gap-4 rounded-2xl bg-surface-container-low p-4">
      <p class="text-body-m text-on-surface-variant">{t('products.edit.shade')}</p>
      <ShadePicker hex={hex} onPick={setHex} i18n={i18n} />
      <div class="grid gap-3 @md:grid-cols-2">
        {LOCALES.map(({ id }) => (
          <Field
            key={id}
            label={LOCALES.length > 1 ? t('settings.inLanguage', { what: t('products.edit.colorName'), language: language.of(id) ?? id }) : t('products.edit.colorName')}
            value={label[id]!}
            maxLength={limits.colorName}
            autoComplete="off"
            error={asked && !label[id]!.trim() ? t('products.edit.write') : undefined}
            shake={label[id]!.trim() ? 0 : asked}
            onInput={(v) => setLabel((now) => ({ ...now, [id]: v }))}
          />
        ))}
      </div>
      <span class="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="text" class="rounded-full" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type="button" variant="tonal" class="rounded-full" onClick={add}>
          {t('products.edit.addColor')}
        </Button>
      </span>
    </div>
  );
}

function ChoicesStep({ piece, edit, asked, lacks, i18n, price, onPrice }: Part & { price?: string; onPrice: (v: string) => void }) {
  const { t, l, size, intl } = i18n;
  const [own, setOwn] = useState(false);
  const [left, setLeft] = useState(false);
  const ids = piece.colors.map((c) => c.id);
  /** Those it has, then the others on offer; one taken off stays until the page is left, to be put back. */
  const before = useRef(piece.colors);
  const offered = [...new Map([...before.current, ...piece.colors, ...palette].map((c) => [c.id, c])).values()];
  const sizes = sizesFor(piece.category, piece.sizes);
  const error = (what: Lack, text: string) => (
    <div class="-mt-4">
      <Reveal open={asked > 0 && lacks.includes(what)}>
        <p class="pt-3 text-body-m text-error" role={asked && lacks.includes(what) ? 'alert' : undefined}>{text}</p>
      </Reveal>
    </div>
  );
  return (
    <>
      <section class={PANEL}>
        <div class="flex flex-col gap-1">
          <h3 class="font-display text-headline-s">{t('products.field.colors')}</h3>
          <p class="text-body-m text-on-surface-variant">{t('products.edit.colorsText')}</p>
        </div>
        <div class="flex flex-wrap gap-2" role="group" aria-label={t('products.field.colors')}>
          {offered.map((c) => (
            <button
              key={c.id}
              type="button"
              data-ripple
              aria-pressed={ids.includes(c.id)}
              disabled={!ids.includes(c.id) && ids.length >= limits.colorsMost}
              class={`${CHIP} pr-4 pl-3 disabled:opacity-50`}
              onClick={() => (edit((p) => ({ ...p, colors: ids.includes(c.id) ? p.colors.filter((x) => x.id !== c.id) : [...p.colors, c] })), haptic(6))}
            >
              {swatch(c.hex)}
              {l(c.label)}
            </button>
          ))}
          {!own && (
            <button type="button" data-ripple class={`${CHIP} border-dashed pr-4 pl-3`} onClick={() => setOwn(true)}>
              <SvgIcon name="add-rounded" class="size-5" />
              {t('products.edit.otherColor')}
            </button>
          )}
        </div>
        {own && (
          <OwnColour
            others={offered}
            i18n={i18n}
            onClose={() => setOwn(false)}
            onAdd={(c) => {
              before.current = [...before.current, c];
              edit((p) => ({ ...p, colors: [...p.colors, c] }));
              setOwn(false);
              haptic([10, 40, 10]);
            }}
          />
        )}
        {error('colors', t('products.edit.pickColor'))}
      </section>
      <section class={PANEL}>
        <h3 class="font-display text-headline-s">{t('products.field.sizes')}</h3>
        {sizes.length ? (
          <div class="flex flex-wrap gap-2" role="group" aria-label={t('products.field.sizes')}>
            {sizes.map((s) => (
              <button key={s} type="button" data-ripple aria-pressed={piece.sizes.includes(s)} class={`${CHIP} min-w-13 px-4`} onClick={() => (edit((p) => ({ ...p, sizes: withSize(p.category, p.sizes, s) })), haptic(6))}>
                {size(s)}
              </button>
            ))}
          </div>
        ) : (
          <p class="rounded-2xl border border-dashed border-outline-variant p-4 text-body-m text-on-surface-variant">{t('products.edit.sizesLater')}</p>
        )}
        {error('sizes', t('products.edit.pickSize'))}
        <p class="text-body-m text-on-surface-variant">{t('products.edit.stockText')}</p>
      </section>
      {price !== undefined && (
        <section class={PANEL}>
          <h3 class="font-display text-headline-s">{t('products.price')}</h3>
          <Field
            label={t('products.price')}
            value={price}
            onInput={onPrice}
            onBlur={() => setLeft(true)}
            inputMode="numeric"
            autoComplete="off"
            maxLength={16}
            shake={lacks.includes('price') ? asked : 0}
            valid={!lacks.includes('price')}
            required
            error={(asked > 0 || left) && lacks.includes('price') ? t('products.price.wrong', { min: 1, max: new Intl.NumberFormat(intl).format(rules.maxPrice) }) : undefined}
            trailing={<span class="pr-3.5 text-label-l text-on-surface-variant">{shop.currency}</span>}
          />
        </section>
      )}
    </>
  );
}

/** What is still missing, or what will change, and the button that publishes it. */
function PublishStep({ piece, edit, lacks, i18n, live, waiting, busy, onGo, onPublish, onDiscard }: Part & { live?: Piece; waiting: boolean; busy: boolean; onGo: (step: Step) => void; onPublish: () => void; onDiscard: () => void }) {
  const { t } = i18n;
  const changed = live ? changedIn(live, tidy(piece)) : [];
  const idle = !!live && !changed.length;
  const row = 'flex min-h-14 animate-rise-in items-center justify-between gap-3 rounded-2xl bg-surface-container-low py-2 pr-2 pl-4 text-body-l';
  return (
    <section class={PANEL}>
      <div class="flex flex-col gap-1">
        <h3 class="font-display text-headline-s">{t(lacks.length ? 'products.publish.lacks' : idle ? 'products.publish.idle' : live ? 'products.publish.changes' : 'products.publish.ready')}</h3>
        <p class="text-body-m text-on-surface-variant">{t(lacks.length ? 'products.publish.lacksText' : idle ? 'products.publish.idleText' : live ? 'products.publish.changesText' : 'products.publish.readyText')}</p>
      </div>
      {lacks.length > 0 ? (
        <ul class="flex flex-col gap-2">
          {lacks.map((what, i) => (
            <li key={what} style={{ animationDelay: `${i * 40}ms` }} class="animate-rise-in">
              <button type="button" data-ripple class={`state-layer press-morph w-full text-left ${row} pr-4!`} onClick={() => onGo(STEP_OF[what])}>
                {t(what === 'price' ? 'products.price' : `products.field.${what}`)}
                <SvgIcon name="arrow-forward-rounded" class="size-5" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        changed.length > 0 && (
          <ul class="flex flex-col gap-2">
            {changed.map((what) => (
              <li key={what} class={row}>
                {t(`products.field.${what}`)}
                <ToolButton icon="undo-rounded" label={t('settings.undo', { what: t(`products.field.${what}`) })} onClick={() => edit((p) => withBack(p, live!, what))} />
              </li>
            ))}
          </ul>
        )
      )}
      {!lacks.length && !idle && (
        <Button type="button" variant="inverse" busy={busy} disabled={waiting} class="lux-gleam h-14 w-full rounded-full tracking-[0.12em] uppercase" onClick={onPublish}>
          {t(waiting ? 'products.edit.sending' : 'settings.publish')}
        </Button>
      )}
      {!idle && (
        <AskFirst label={t(live ? 'settings.discard' : 'products.publish.discard')} question={t(live ? 'settings.discardSure' : 'products.publish.discardSure')} keep={t('common.cancel')} yes={t(live ? 'settings.discard' : 'products.publish.discard')} busy={busy} onYes={onDiscard} />
      )}
    </section>
  );
}
/** One part as it is in the shop; the kind goes with its department. */
function withBack(p: Piece, live: Piece, what: PieceField): Piece {
  const parts: PieceField[] = what === 'category' ? ['category', 'subcategory', 'sizes', 'measures'] : [what];
  return { ...p, ...Object.fromEntries(parts.map((x) => [x, live[x]])) };
}

interface Props {
  /** The product or draft to edit; without one, a new product. */
  id?: string;
  /** The step to begin with. */
  start?: Step;
  api: ConsoleBackend;
  i18n: I18n;
  brands: { id: string; label: string }[];
  departments: Department[];
  /** The names of the shop's other products, in lower case. */
  taken: Set<string>;
  /** What it costs in the shop now. */
  priceNow?: number;
  /** Where to see a photo of the shop's files. */
  files: Record<string, string>;
  /** The list takes over what was kept, published or discarded (then without a product). */
  onKept: (id: string, opened: Partial<Opened>) => void;
  onClose: (id?: string) => void;
  onAnother: () => void;
  failed: (e: unknown) => void;
}

export function PieceEditor({ id, start = 'photos', api, i18n, brands, departments, taken, priceNow, files, onKept, onClose, onAnother, failed }: Props) {
  const { t, l, locale, href, money } = i18n;
  const [piece, setPiece] = useState<Piece | undefined>(id ? undefined : emptyPiece);
  const [live, setLive] = useState<Piece>();
  const [price, setPrice] = useState('');
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [step, setStep] = useState<Step>(start);
  const [language, setLanguage] = useState(locale);
  const [shown, setShown] = useState(0);
  const [asked, setAsked] = useState(0);
  const [kept, setKept] = useState<'saving' | 'saved'>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Opened>();
  const [sending, setSending] = useState<Sending[]>([]);
  const [small, setSmall] = useState(new Set<string>());
  const top = useRef<HTMLDivElement>(null);
  /** What is being edited, as of now: requests go one at a time, each with what the one before it answered. */
  const now = useRef<{ id?: string; rev?: string; piece: Piece; price: string; live?: Piece; sent?: { content: Piece; price?: number } }>({ id, piece: emptyPiece(), price: '' });
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const timer = useRef(0);

  const take = ({ piece: p }: Opened) => {
    const content = p.draft?.content ?? p.live!;
    const cost = p.draft?.price ? String(p.draft.price) : '';
    now.current = { id: p.id, rev: p.draft?.rev, piece: content, price: cost, live: p.live, sent: { content, price: p.draft?.price } };
    setPiece(content);
    setLive(p.live);
    setPrice(cost);
    setPhotos((all) => ({ ...all, ...p.photos }));
  };
  const say = (e: unknown) => {
    failed(e);
    const key = e instanceof AccountError ? e.key : 'auth.error.generic';
    setError(t(key));
    haptic([30, 40, 30]);
    return key;
  };
  const load = () => {
    setError('');
    return api.piece(now.current.id!).then(take, say);
  };
  useEffect(() => void (id && load()), []);

  const send = () => {
    window.clearTimeout(timer.current);
    timer.current = 0;
    line.current = line.current.then(async () => {
      const { piece: p, rev, id: at, sent, live: base } = now.current;
      const content = tidy(p);
      const cost = base ? undefined : readPrice(now.current.price);
      if (sent ? same(sent, { content, price: cost }) : untouched(content) && !cost) return;
      setKept('saving');
      try {
        const answer = await api.setPiece({ do: 'draft', content, ...(at ? { id: at } : {}), ...(rev ? { rev } : {}), ...(cost ? { price: cost } : {}) });
        const opened = answer.piece!;
        now.current = { ...now.current, id: opened.id, rev: opened.draft?.rev, sent: { content, price: cost } };
        setError('');
        setKept('saved');
        onKept(opened.id, answer);
      } catch (e) {
        setKept(undefined);
        // Someone else was quicker: show how it is now, with why.
        if (say(e) === 'products.error.changed' && at) await api.piece(at).then(take, () => undefined);
      }
    });
    return line.current;
  };
  const later = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(send, PAUSE);
  };
  const edit = (change: (p: Piece) => Piece) => {
    now.current.piece = change(now.current.piece);
    setPiece(now.current.piece);
    later();
  };
  // Leaving keeps what was just changed.
  useEffect(() => {
    const away = () => document.visibilityState === 'hidden' && timer.current && void send();
    document.addEventListener('visibilitychange', away);
    return () => {
      document.removeEventListener('visibilitychange', away);
      if (timer.current) void send();
    };
  }, []);

  const post = async (s: Sending) => {
    setSending((all) => all.map((x) => (x.key === s.key ? { ...x, error: undefined } : x)));
    const fail = (key: string, lost = false) => setSending((all) => all.map((x) => (x.key === s.key ? { ...x, error: t(key), lost } : x)));
    const ready = await readyPhoto(s.file);
    if (!ready) return fail('products.error.unreadable', true);
    try {
      const { photo } = await api.photo(ready.blob);
      // The photo on this device goes on being shown; it is the same one.
      setPhotos((all) => ({ ...all, [photo]: s.url }));
      if (Math.min(ready.width, ready.height) < limits.photoSmall) setSmall((all) => new Set(all).add(photo));
      setSending((all) => all.filter((x) => x.key !== s.key));
      edit((p) => ({ ...p, images: [...p.images, { photo }] }));
    } catch (e) {
      failed(e);
      fail(e instanceof AccountError ? e.key : 'products.error.photo');
    }
  };
  const addFiles = async (given: File[]) => {
    const room = limits.photosMost - now.current.piece.images.length - sending.length;
    const fresh = given.slice(0, room).map((file): Sending => ({ key: crypto.randomUUID(), url: URL.createObjectURL(file), file }));
    setSending((all) => [...all, ...fresh]);
    haptic(6);
    // One after the other, in the order they were picked.
    for (const s of fresh) await post(s);
  };

  const go = (to: Step) => {
    setStep(to);
    // Each step begins without reproaches.
    setAsked(0);
    if (timer.current) void send();
    top.current?.scrollIntoView({ block: 'start' });
  };
  // What is missing may be further down its step.
  useEffect(() => {
    if (!asked) return;
    const first = top.current?.querySelector<HTMLElement>('form [aria-invalid=true], form [role=alert]');
    first?.scrollIntoView({ block: 'center' });
    first?.focus({ preventScroll: true });
  }, [asked]);
  const cost = live ? priceNow : readPrice(price);
  const lacks = piece ? missing(piece, cost, !live) : [];
  /** What keeps them on this side of a step; a photo on its way will do. */
  const waiting = sending.some((s) => !s.error);
  const needs = lacks.filter((what) => what !== 'images' || !waiting);
  const reach = furthest(needs);
  /** To a step, or to what has to be filled in first. */
  const tryStep = (to: Step) => {
    if (STEPS.indexOf(to) <= STEPS.indexOf(reach)) return go(to);
    if (reach !== step) go(reach);
    setAsked((n) => n + 1);
    haptic([30, 40, 30]);
  };
  // A draft opens no further than it has come.
  const opened = !!piece;
  useEffect(() => {
    if (opened && STEPS.indexOf(step) > STEPS.indexOf(reach)) go(reach);
  }, [opened]);
  const act = async (action: 'publish' | 'discard') => {
    setBusy(true);
    setError('');
    await send();
    const { id: at, rev } = now.current;
    try {
      if (action === 'discard') {
        const answer = at && rev ? await api.setPiece({ do: 'discard', id: at }) : {};
        if (at) onKept(at, answer);
        haptic([10, 40, 10]);
        return onClose(answer.product?.id);
      }
      if (!at || !rev) return;
      const answer = (await api.setPiece({ do: 'publish', id: at, rev })) as Opened;
      onKept(at, answer);
      setDone(answer);
      haptic([10, 40, 10, 40, 60]);
      top.current?.scrollIntoView({ block: 'start' });
    } catch (e) {
      if (say(e) === 'products.error.changed' && at) await api.piece(at).then(take, () => undefined);
      top.current?.scrollIntoView({ block: 'start' });
    } finally {
      setBusy(false);
    }
  };

  const see = useMemo(() => (p: Photo) => (p.photo ? photos[p.photo] : files[p.src ?? '']), [photos, files]);
  const back = (
    <button type="button" data-ripple onClick={() => onClose(live ? now.current.id : undefined)} class="state-layer press-morph -ml-2 inline-flex h-11 w-fit items-center gap-1.5 rounded-full pr-4 pl-2 text-label-l font-medium whitespace-nowrap">
      <SvgIcon name="arrow-back-rounded" class="size-5" />
      {t(live ? 'products.edit.back' : 'products.back')}
    </button>
  );
  if (!piece)
    return (
      <div class="flex flex-col items-start gap-3 pt-3">
        {back}
        {error ? (
          <>
            <Notice tone="error">{error}</Notice>
            <Button type="button" variant="tonal" class="rounded-full" onClick={() => void load()}>
              {t('courier.retry')}
            </Button>
          </>
        ) : (
          <Spinner label={t('common.loading')} />
        )}
      </div>
    );

  const stage = (
    <PieceStage
      name={l(piece.name[language] ? piece.name[language] : piece.name)}
      brand={brands.find((b) => b.id === piece.brand)?.label}
      description={piece.description[language] ?? ''}
      price={cost ? money(String(cost), shop.currency) : undefined}
      photos={piece.images.map((i) => see(i) ?? '')}
      shown={Math.min(shown, Math.max(0, piece.images.length - 1))}
      onShow={setShown}
      colors={piece.colors.map((c) => ({ ...c, name: c.label[language] ?? l(c.label), photo: piece.images.findIndex((i) => i.color === c.id) }))}
      sizes={piece.sizes.map(createI18n(language).size)}
      tag={piece.tag ? createI18n(language).t(`tag.${piece.tag}`) : undefined}
      language={LOCALES.length > 1 ? new Intl.DisplayNames([i18n.intl], { type: 'language' }).of(language) : undefined}
      i18n={i18n}
    />
  );
  if (done)
    return (
      <div ref={top} class="grid scroll-mt-20 grid-cols-[minmax(0,1fr)] items-start gap-5 pt-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section class="lux-banner relative isolate flex animate-rise-in flex-col items-center gap-4 overflow-clip rounded-[1.75rem] px-6 py-10 text-center" role="status">
          <div aria-hidden="true" class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
          <Seal state="done" fresh />
          <h2 class="font-display text-headline-m text-balance">{t(live ? 'products.published' : 'products.published.new', { name: l(done.piece.live!.name) })}</h2>
          <p class="max-w-prose text-body-l text-on-surface-variant">{t('products.published.text')}</p>
          <div class="flex flex-wrap justify-center gap-2.5 pt-2">
            <Button type="button" variant="inverse" class="rounded-full" onClick={() => onClose(done.product.id)}>
              {t('products.published.open')}
            </Button>
            <Button type="button" variant="tonal" class="rounded-full" onClick={onAnother}>
              <SvgIcon name="add-rounded" class="size-5" />
              {t('products.add')}
            </Button>
          </div>
          {import.meta.env.DEV && (
            <a href={href(`/products/${done.product.id}/`)} target="_blank" rel="noopener" class="text-label-l underline underline-offset-4">
              {t('products.see')}
            </a>
          )}
        </section>
        {stage}
      </div>
    );

  const part: Part = { piece, edit, asked, lacks, i18n };
  const at = STEPS.indexOf(step);
  const here = needs.filter((what) => STEP_OF[what] === step);
  const listed = new Intl.ListFormat(i18n.intl).format(here.map((what) => t(what === 'price' ? 'products.price' : `products.field.${what}`).toLocaleLowerCase(i18n.intl)));
  const body: Record<Step, () => ComponentChildren> = {
    photos: () => <PhotosStep {...part} see={see} sending={sending} small={small} onFiles={(f) => void addFiles(f)} onAgain={(s) => void post(s)} onDrop={(key) => setSending((all) => all.filter((x) => x.key !== key))} />,
    texts: () => <TextsStep {...part} taken={taken} brands={brands} departments={departments} onLanguage={setLanguage} />,
    choices: () => (
      <ChoicesStep
        {...part}
        price={live ? undefined : price}
        onPrice={(v) => {
          now.current.price = v;
          setPrice(v);
          later();
        }}
      />
    ),
    measures: () => <MeasuresStep piece={piece} edit={edit} asked={asked} i18n={i18n} panel={PANEL} chip={CHIP} />,
    publish: () => (
      <PublishStep
        {...part}
        live={live}
        waiting={waiting}
        busy={busy}
        onGo={(to) => (go(to), setAsked((n) => n + 1))}
        onPublish={() => void act('publish')}
        onDiscard={() => void act('discard')}
      />
    ),
  };
  return (
    <div ref={top} class="flex scroll-mt-20 animate-fade-in flex-col gap-4 pt-3">
      <div class="flex min-h-11 items-center justify-between gap-3">
        {back}
        {kept && (
          <span key={kept} class="inline-flex h-8 animate-pop-in items-center gap-1.5 rounded-full bg-secondary-container px-3 text-label-m font-medium whitespace-nowrap text-on-secondary-container" role="status">
            {kept === 'saving' ? <LoadingIndicator class="size-4" /> : <SvgIcon name="check-rounded" class="size-4" />}
            {t(kept === 'saving' ? 'settings.saving' : 'products.edit.kept')}
          </span>
        )}
      </div>
      <header class="flex flex-col gap-1 px-1">
        <p class={`${LABEL} text-on-surface-variant`}>{t(live ? 'products.edit.title' : 'products.edit.new')}</p>
        <h2 class="font-display text-headline-m leading-tight text-balance">{l(piece.name).trim() || Object.values(piece.name).find((x) => x.trim()) || t('products.edit.unnamed')}</h2>
      </header>
      {error && <Notice tone="error">{error}</Notice>}
      <div class="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <form
          class="@container flex min-w-0 flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (at < STEPS.length - 1) tryStep(STEPS[at + 1]!);
          }}
        >
          <Steps
            free
            steps={STEPS.map((s) => ({ id: s, label: t(`products.step.${s}`), ...(s === 'publish' ? {} : { ready: !lacks.some((what) => STEP_OF[what] === s) && (s !== 'measures' || !!tidyMeasures(piece)) }), locked: STEPS.indexOf(s) > STEPS.indexOf(reach) }))}
            at={step}
            label={t('products.steps')}
            onGo={tryStep}
          />
          <div key={step} class="flex animate-rise-in flex-col gap-4">
            {body[step]()}
          </div>
          {step !== 'publish' && (
            <div class="-mb-1">
              <Reveal open={here.length > 0}>
                <p class={`flex items-start gap-2 px-1 pb-1 text-body-m transition-colors duration-(--duration-effects) ${asked ? 'text-error' : 'text-on-surface-variant'}`} aria-live="polite">
                  <SvgIcon name={asked ? 'error-outline-rounded' : 'edit-note-rounded'} class="mt-px size-5 shrink-0" />
                  {t(step === 'measures' ? 'products.measures.fix' : 'products.edit.toGoOn', { what: listed })}
                </p>
              </Reveal>
            </div>
          )}
          {step !== 'publish' && (
            <div class={`flex flex-wrap items-center gap-3 ${at ? 'justify-between' : 'justify-end'}`}>
              {at > 0 && <StepBack label={t(`products.step.${STEPS[at - 1]!}`)} onClick={() => go(STEPS[at - 1]!)} />}
              <StepNext label={t(`products.step.${STEPS[at + 1]!}`)} />
            </div>
          )}
        </form>
        {/* On a phone it is seen before publishing; beside every step where there is room. */}
        <div class={`lg:sticky lg:top-20 ${step === 'publish' ? '' : 'max-lg:hidden'}`}>{stage}</div>
      </div>
    </div>
  );
}
