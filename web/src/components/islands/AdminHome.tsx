// The home page as the shop arranges it, a page of the settings
// (settings-page.tsx): its opening, whose parts are changed by tapping them in
// the picture, and the sections below it, which can be moved, left out and
// filled. A change is a draft until it is published.
import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import settingsJson from '@/data/settings.json';
import { lackingWords, onSale, type Cover, type Home, type HomePhoto, type SectionId, type Tile } from '@/lib/home';
import { createI18n, LOCALES, type I18n, type Localized } from '@/lib/i18n';
import { factsOf, movedTo, photoKey, words, type Department, type Photo, type Words } from '@/lib/piece-draft';
import type { ProductFacts, ShopProduct } from '@/lib/products';
import { same } from '@/lib/settings';
import { Doorstep, useDoor, type Inside } from './console-ui';
import { Field, haptic, Reveal, Switch } from './fields';
import { PhotoSheet, PieceSheet, type Item, type Shot } from './home-pickers';
import { HomeOpening, PageMap, useGlide, type Part } from './home-visuals';
import { SelectField } from './picker';
import { SettingsPage, type Editor, type PageProps } from './settings-page';
import { Beside } from './stage';
import { SvgIcon } from './SvgIcon';
import { Button, Segments, ToolButton } from './ui';

const specs = settingsJson.fields;
const PANEL = 'flex min-w-0 animate-rise-in flex-col gap-4 rounded-[1.25rem] border border-outline-variant/60 p-4 sm:p-5';

/** What a department is called and says of itself, in every language. */
export type About = Record<string, Record<'label' | 'title' | 'blurb', Localized>>;
interface Props extends PageProps {
  locale: string;
  facts: ProductFacts[];
  departments: Department[];
  brands: { id: string; label: string }[];
  about: About;
  shots: Shot[];
}

/** The products and photos the shop has now, laid over what the page was built with. */
function useShelves({ api }: Inside, { facts, departments, brands, shots, locale }: Pick<Props, 'facts' | 'departments' | 'brands' | 'shots' | 'locale'>) {
  const [now, setNow] = useState<ShopProduct[]>();
  const [sent, setSent] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, string>>({});
  useEffect(() => {
    // Without them, the page goes by what it was built with.
    void api.products().then(({ products, photos }) => (setNow(products), setSent(photos)), () => undefined);
    void fetch('/product-photos.json').then((r) => r.json()).then(setFiles, () => undefined);
  }, []);
  return useMemo(() => {
    const see = (p: Photo) => (p.photo ? sent[p.photo] : files[p.src ?? '']);
    const items: Item[] = !now
      ? facts
      : now.flatMap((p) => {
          if (p.draft?.new) return [];
          const looks = p.card ? factsOf(p.id, p.card, locale, departments, brands, see) : facts.find((f) => f.id === p.id);
          return looks ? [{ ...looks, hidden: p.hidden }] : [];
        });
    const uploads = (now ?? []).flatMap((p): Shot[] => (p.card?.image?.photo && !p.draft ? [{ image: { photo: p.card.image.photo }, of: p.id }] : []));
    return { items, shots: [...uploads, ...shots], see };
  }, [now, sent, files]);
}
type Shelves = ReturnType<typeof useShelves>;
interface Given extends Editor {
  shelves: Shelves;
  departments: Department[];
  about: About;
}

interface Line {
  id: string;
  label: string;
  value: Words;
  max: number;
  optional?: boolean;
  multiline?: boolean;
  hint?: string;
}
/** Texts in every language of the shop, one language at a time, with what is still to write in the others. */
function Texts({ lines, language, onLanguage, onInput, onLeave, shake, i18n }: { lines: Line[]; language: string; onLanguage: (id: string) => void; onInput: (id: string, value: Words) => void; onLeave: () => void; shake: number; i18n: I18n }) {
  const { t, intl } = i18n;
  const [left, setLeft] = useState<string[]>([]);
  const named = new Intl.DisplayNames([intl], { type: 'language' });
  const list = (all: string[]) => new Intl.ListFormat(intl).format(all);
  const lacks = (id: string) => lines.filter((x) => lackingWords(x.value, id, x.optional));
  const others = LOCALES.filter(({ id }) => id !== language && lacks(id).length);
  return (
    <div class="flex flex-col gap-4">
      {LOCALES.length > 1 && (
        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span class="text-label-l font-medium">{t('settings.home.words')}</span>
          <Segments value={language} label={t('settings.home.language')} options={LOCALES.map(({ id }) => ({ id: id as string, label: named.of(id) ?? id }))} onChange={onLanguage} />
        </div>
      )}
      {lines.map((x) => {
        const value = x.value[language] ?? '';
        const lacking = lackingWords(x.value, language, x.optional);
        return (
          <Field
            key={x.id}
            multiline={x.multiline}
            label={x.optional ? t('settings.home.optional', { what: x.label }) : x.label}
            value={value}
            maxLength={x.max}
            autoComplete="off"
            hint={value.length > x.max * 0.8 ? t('settings.length', { count: value.length, max: x.max }) : value ? undefined : x.hint}
            error={lacking && (shake > 0 || left.includes(x.id + language)) ? t(Object.values(x.value).some((v) => v.trim()) ? 'settings.textMissing' : 'settings.home.write') : undefined}
            shake={lacking ? shake : 0}
            onInput={(v) => onInput(x.id, { ...x.value, [language]: v })}
            onBlur={() => {
              setLeft((all) => [...all, x.id + language]);
              onLeave();
            }}
          />
        );
      })}
      {others.map(({ id }) => (
        <div key={id} class={`flex animate-rise-in flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl px-4 py-3 text-body-m ${shake ? 'bg-error-container text-on-error-container' : 'bg-secondary-container text-on-secondary-container'}`} role="status">
          <span>{t('settings.home.stillToWrite', { language: named.of(id) ?? id, what: list(lacks(id).map((x) => x.label)) })}</span>
          <Button type="button" variant="inverse" class="h-10 rounded-full" onClick={() => onLanguage(id)}>
            {t('settings.home.writeIt')}
          </Button>
        </div>
      ))}
    </div>
  );
}

/** A department to pick, with how many products it has on sale; `instead` is the one shown when it has none. */
function DepartmentField({ value, label, instead, onChange, shelves, departments, i18n }: { value: string; label: string; instead?: string; onChange: (id: string) => void } & Pick<Given, 'shelves' | 'departments' | 'i18n'>) {
  const { t } = i18n;
  const count = (id: string) => shelves.items.filter((x) => x.category === id && !x.hidden).length;
  const name = (id?: string) => departments.find((d) => d.id === id)?.label ?? '';
  return (
    <div class="flex flex-col gap-2">
      <SelectField label={label} value={value} required i18n={i18n} options={departments.map((d) => ({ value: d.id, label: d.label, detail: String(count(d.id)) }))} onChange={onChange} />
      {!count(value) && <Aside>{instead && instead !== value ? t('settings.home.instead', { department: name(value), other: name(instead) }) : t('settings.home.leftOut', { department: name(value) })}</Aside>}
    </div>
  );
}

const Aside = ({ children }: { children: ComponentChildren }) => (
  <p class="flex animate-rise-in items-start gap-2 px-1 text-body-m text-on-surface-variant" role="status">
    <SvgIcon name="info-outline-rounded" class="mt-px size-5 shrink-0" />
    <span>{children}</span>
  </p>
);

function PhotoRow({ url, small, onChange, i18n: { t }, children }: { url?: string; small: boolean; onChange: () => void; i18n: I18n; children?: ComponentChildren }) {
  return (
    <div class="flex flex-col gap-3">
      <div class="flex items-center gap-4">
        <span class="relative grid h-24 w-20 shrink-0 place-items-center overflow-hidden rounded-t-full rounded-b-xl bg-surface-container text-on-surface-variant">
          {url ? <img key={url} src={url} alt="" class="size-full animate-fade-in object-cover" /> : <SvgIcon name="image-outline-rounded" class="size-7" />}
        </span>
        <div class="flex min-w-0 flex-col items-start gap-2.5">
          <Button type="button" variant="tonal" class="rounded-full" onClick={onChange}>
            <SvgIcon name="swap-horiz-rounded" class="size-5" />
            {t('settings.home.changePhoto')}
          </Button>
          {children}
        </div>
      </div>
      {small && <p class="px-1 text-body-m text-error">{t('products.edit.smallText')}</p>}
    </div>
  );
}

type WrittenCover = Omit<Cover, 'eyebrow' | 'title' | 'text' | 'alt'> & Record<'eyebrow' | 'title' | 'text' | 'alt', Words>;
type WrittenTile = Omit<Tile, 'alt'> & { alt: Words };
const PARTS: Part[] = ['cover', 'first', 'second', 'spotlight'];
const isTile = (part: Part) => part === 'first' || part === 'second';

function Opening({ values, keep, leave, send, shake, shelves, departments, about, see, i18n }: Given & { see: (p: HomePhoto) => string | undefined }) {
  const { t, intl, locale } = i18n;
  const [at, setAt] = useState<Part>('cover');
  const [language, setLanguage] = useState(locale);
  const [cover, setCover] = useState<WrittenCover>(() => {
    const x = values['home.cover'];
    return { ...x, eyebrow: words(x.eyebrow), title: words(x.title), text: words(x.text), alt: words(x.alt) };
  });
  const [tiles, setTiles] = useState<WrittenTile[]>(() => values['home.tiles'].map((x) => ({ ...x, alt: words(x.alt) })));
  const [picking, setPicking] = useState<'photo' | 'piece'>();
  const [small, setSmall] = useState<string[]>([]);
  const panel = useRef<HTMLDivElement>(null);
  const home = { ...homeOf(values), cover, tiles };
  const shown = onSale(home, shelves.items);
  const said = (id: string, what: 'label' | 'title' | 'blurb', lang = locale) => words(about[id]?.[what])[lang] ?? '';

  const changeCover = (patch: Partial<WrittenCover>, later = false) => {
    const next = { ...cover, ...patch };
    setCover(next);
    keep('home.cover', next, later);
  };
  const tileAt = at === 'second' ? 1 : 0;
  const tile = tiles[tileAt]!;
  const changeTile = (patch: Partial<WrittenTile>, later = false) => {
    const next = tiles.map((x, i) => (i === tileAt ? { ...x, ...patch } : x));
    setTiles(next);
    keep('home.tiles', next, later);
  };
  // What keeps it from being published may be in a part that is not open.
  const wrong = (part: Part) => LOCALES.some(({ id }) => (part === 'cover' ? lackingWords(cover.eyebrow, id) || (['title', 'text', 'alt'] as const).some((f) => lackingWords(cover[f], id, true)) : isTile(part) && lackingWords(tiles[part === 'second' ? 1 : 0]!.alt, id, true)));
  useEffect(() => {
    if (shake && !wrong(at)) setAt(PARTS.find(wrong) ?? at);
  }, [shake]);

  const go = (part: Part) => {
    setAt(part);
    // On a phone, what is tapped may be far above its fields.
    requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' }));
  };
  const isCover = at === 'cover';
  const image = isCover ? cover.image : tile.image;
  const fields = specs['home.cover'].fields;
  const altLine: Line = { id: 'alt', label: t('settings.home.alt'), value: isCover ? cover.alt : tile.alt, max: fields.alt.max, optional: true, hint: t('settings.home.altText') };
  const own = (what: 'title' | 'blurb') => t('settings.home.own', { text: said(shown.cover, what, language) });
  const spotlight = values['home.spotlight'];
  const lit = shelves.items.find((x) => x.id === spotlight);
  return (
    <div class="flex flex-col gap-4">
      <HomeOpening
        at={at}
        onGo={go}
        i18n={i18n}
        language={LOCALES.length > 1 ? new Intl.DisplayNames([intl], { type: 'language' }).of(language) : undefined}
        cover={{ url: see(cover.image), focus: cover.focus, eyebrow: cover.eyebrow[language] ?? '', title: cover.title[language]?.trim() || said(shown.cover, 'title', language), text: cover.text[language]?.trim() || said(shown.cover, 'blurb', language) }}
        tiles={tiles.map((x, i) => ({ url: see(x.image), label: said(shown.tiles[i]!, 'label', language) }))}
        spotlight={shown.spotlight}
      />
      <div key={at} ref={panel} class={`${PANEL} @container scroll-mt-24 scroll-mb-28`}>
        <div class="flex flex-col gap-0.5">
          <h3 class="font-display text-title-l leading-tight">{t(`settings.home.part.${at}`)}</h3>
          <p class="text-body-m text-on-surface-variant">{t(`settings.home.part.${isTile(at) ? 'tile' : at}Text`)}</p>
        </div>
        {at === 'spotlight' ? (
          <>
            {(spotlight || shown.spotlight) && (
              <ul>
                <Chosen item={spotlight ? lit : shown.spotlight} name={(spotlight ? lit?.name : shown.spotlight?.name) ?? t('settings.home.gone')} onChange={() => setPicking('piece')} i18n={i18n} />
              </ul>
            )}
            {!spotlight && shown.spotlight && <Aside>{t('settings.home.unpickedPiece')}</Aside>}
            {(spotlight ? !lit || lit.hidden : !shown.spotlight) && <Aside>{shown.spotlight ? t('settings.home.offSale', { other: shown.spotlight.name }) : t('settings.home.nothing')}</Aside>}
          </>
        ) : (
          <>
            <PhotoRow url={see(image)} small={small.includes(photoKey(image))} onChange={() => setPicking('photo')} i18n={i18n}>
              {isCover && (
                <span class="flex max-w-full flex-col gap-1.5">
                  <span class="text-label-m text-on-surface-variant">{t('settings.home.focus')}</span>
                  <Segments value={cover.focus} label={t('settings.home.focus')} options={(['top', 'center', 'bottom'] as const).map((id) => ({ id, label: t(`settings.home.focus.${id}`) }))} onChange={(focus) => changeCover({ focus })} />
                </span>
              )}
            </PhotoRow>
            <DepartmentField
              label={t('settings.home.leadsTo')}
              value={isCover ? cover.category : tile.category}
              instead={isCover ? shown.cover : shown.tiles[tileAt]}
              shelves={shelves}
              departments={departments}
              i18n={i18n}
              onChange={(category) => (isCover ? changeCover({ category }) : changeTile({ category }))}
            />
            <Texts
              lines={
                isCover
                  ? [
                      { id: 'eyebrow', label: t('settings.home.eyebrow'), value: cover.eyebrow, max: fields.eyebrow.max },
                      { id: 'title', label: t('settings.home.title'), value: cover.title, max: fields.title.max, optional: true, hint: own('title') },
                      { id: 'text', label: t('settings.home.text'), value: cover.text, max: fields.text.max, optional: true, multiline: true, hint: own('blurb') },
                      altLine,
                    ]
                  : [altLine]
              }
              language={language}
              onLanguage={setLanguage}
              shake={shake}
              i18n={i18n}
              onInput={(id, value) => (isCover ? changeCover({ [id]: value }, true) : changeTile({ alt: value }, true))}
              onLeave={() => leave(isCover ? 'home.cover' : 'home.tiles')}
            />
          </>
        )}
      </div>
      {picking === 'photo' && (
        <PhotoSheet
          title={t(`settings.home.part.${at}`)}
          shots={shelves.shots}
          items={shelves.items}
          departments={departments}
          picked={image}
          see={see}
          send={send}
          i18n={i18n}
          onClose={() => setPicking(undefined)}
          onPick={(next, blurred) => {
            if (same(next, image)) return;
            if (blurred) setSmall((all) => [...all, photoKey(next)]);
            // What was said of the photo before is not true of this one.
            const patch = { image: next, alt: words() };
            if (isCover) changeCover(patch);
            else changeTile(patch);
          }}
        />
      )}
      {picking === 'piece' && <PieceSheet title={t('settings.home.part.spotlight')} items={shelves.items} departments={departments} picked={spotlight ? [spotlight] : []} i18n={i18n} onClose={() => setPicking(undefined)} onPick={([id]) => keep('home.spotlight', id)} />}
    </div>
  );
}

/** One product that was picked, with what can be done with it. */
function Chosen({ item, name, number, onChange, i18n: { t }, children }: { item?: Item; name: string; number?: number; onChange: () => void; i18n: I18n; children?: ComponentChildren }) {
  return (
    <li class="flex min-w-0 flex-wrap items-center gap-3 rounded-2xl bg-surface-container-low p-2.5">
      <span class="relative grid h-16 w-13 shrink-0 place-items-center overflow-hidden rounded-t-full rounded-b-lg bg-surface-container text-on-surface-variant">
        {item?.image ? <img key={item.image} src={item.image} alt="" loading="lazy" class={`size-full animate-fade-in object-cover ${item.hidden ? 'opacity-55 grayscale' : ''}`} /> : <SvgIcon name="image-outline-rounded" class="size-6" />}
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="line-clamp-2 text-body-m leading-snug font-medium">
          {number !== undefined && <span class="font-display text-title-s text-brand lining-nums">{number}. </span>}
          {name}
        </span>
        {(!item || item.hidden) && <span class="text-body-m text-on-surface-variant">{t(item ? 'products.tag.hidden' : 'settings.home.goneText')}</span>}
      </span>
      <span class={`flex shrink-0 justify-end gap-1.5 ${children ? 'w-full @lg:w-auto' : ''}`}>
        {children}
        <ToolButton icon="swap-horiz-rounded" label={t('settings.home.swap', { name })} onClick={onChange} />
      </span>
    </li>
  );
}

/** The products of a section, in their order: tapped to move, swap or take out. */
function Pieces({ ids, least, most, title, unpicked, shelves, departments, i18n, onChange }: { ids: string[]; least: number; most: number; title: string; /** What customers see when none is picked. */ unpicked: string; onChange: (ids: string[]) => void } & Pick<Given, 'shelves' | 'departments' | 'i18n'>) {
  const { t } = i18n;
  const [picked, setPicked] = useState<string>();
  const [sheet, setSheet] = useState<'swap' | 'all'>();
  const at = ids.indexOf(picked ?? '');
  const find = (id: string) => shelves.items.find((x) => x.id === id);
  const move = (to: number) => (onChange(movedTo(ids, at, to)), haptic(6));
  const away = ids.filter((id) => !find(id) || find(id)!.hidden).length;
  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-label-l font-medium">{t('settings.home.pieces')}</span>
        {(most > least || !ids.length) && (
          <Button type="button" variant="tonal" class="h-10 rounded-full" onClick={() => setSheet('all')}>
            <SvgIcon name="edit-outline-rounded" class="size-5" />
            {t('settings.home.choose')}
          </Button>
        )}
      </div>
      <ul class="grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-2">
        {ids.map((id, i) => {
          const x = find(id);
          return (
            <li key={id} class="animate-rise-in">
              <button
                type="button"
                data-ripple
                aria-pressed={picked === id}
                aria-label={`${i + 1}. ${x?.name ?? t('settings.home.gone')}`}
                data-tooltip={x?.name ?? t('settings.home.gone')}
                onClick={() => (setPicked(picked === id ? undefined : id), haptic(6))}
                class="state-layer press-morph relative grid aspect-[4/5] w-full place-items-center overflow-hidden rounded-xl bg-surface-container text-on-surface-variant ring-offset-2 ring-offset-surface aria-pressed:ring-2 aria-pressed:ring-on-surface"
              >
                {x?.image ? <img src={x.image} alt="" loading="lazy" class={`size-full object-cover ${x.hidden ? 'opacity-45 grayscale' : ''}`} /> : <SvgIcon name="image-outline-rounded" class="size-6" />}
                <span class="absolute bottom-1 left-1 grid size-6 place-items-center rounded-full bg-surface/90 font-display text-label-l text-on-surface lining-nums">{i + 1}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div class="-mt-3">
        <Reveal open={at >= 0}>
          {at >= 0 && (
            <ul class="pt-3">
              <Chosen item={find(picked!)} name={find(picked!)?.name ?? t('settings.home.gone')} number={at + 1} onChange={() => setSheet('swap')} i18n={i18n}>
                {at > 0 && <ToolButton icon="arrow-back-rounded" label={t('products.edit.earlier')} onClick={() => move(at - 1)} />}
                {at < ids.length - 1 && <ToolButton icon="arrow-forward-rounded" label={t('products.edit.later')} onClick={() => move(at + 1)} />}
                {ids.length > least && <ToolButton icon="delete-outline-rounded" label={t('products.edit.remove')} onClick={() => (onChange(ids.filter((id) => id !== picked)), setPicked(undefined))} />}
              </Chosen>
            </ul>
          )}
        </Reveal>
      </div>
      {!ids.length && <Aside>{unpicked}</Aside>}
      {away > 0 && <Aside>{t(most > least ? 'settings.home.awayFeatured' : 'settings.home.away', { count: away })}</Aside>}
      {sheet === 'all' && <PieceSheet title={title} items={shelves.items} departments={departments} picked={ids.filter(find)} least={least} most={most} i18n={i18n} onClose={() => setSheet(undefined)} onPick={onChange} />}
      {sheet === 'swap' && (
        <PieceSheet title={title} items={shelves.items} departments={departments} picked={[picked!]} taken={ids.filter((id) => id !== picked)} i18n={i18n} onClose={() => setSheet(undefined)} onPick={([id]) => (onChange(ids.map((x) => (x === picked ? id! : x))), setPicked(id))} />
      )}
    </div>
  );
}

/** The home page as the draft has it. */
const homeOf = (v: Editor['values']): Home => ({ sections: v['home.sections'], cover: v['home.cover'], tiles: v['home.tiles'], spotlight: v['home.spotlight'], featured: v['home.featured'], editorial: v['home.editorial'], showcase: v['home.showcase'] });
const ALL = specs['home.sections'].of as SectionId[];
/** Those with something to choose. */
const OPENS: SectionId[] = ['featured', 'editorial', 'showcase'];

function Sections({ values, keep, leave, shake, shelves, departments, about, icons, see, i18n }: Given & { icons: Record<string, string>; see: (p: HomePhoto) => string | undefined }) {
  const { t, l, locale } = i18n;
  const [sections, setSections] = useState(values['home.sections']);
  const [open, setOpen] = useState<SectionId>();
  const [last, setLast] = useState(false);
  const [language, setLanguage] = useState(locale);
  const [featured, setFeatured] = useState(() => ({ ...values['home.featured'], title: words(values['home.featured'].title), note: words(values['home.featured'].note) }));
  const [editorial, setEditorial] = useState(() => ({ ...values['home.editorial'], title: words(values['home.editorial'].title) }));
  const [showcase, setShowcase] = useState(values['home.showcase']);
  const [glide, before] = useGlide<HTMLDivElement>();
  const home = { ...homeOf(values), sections, featured, editorial, showcase };
  const shown = onSale(home, shelves.items);
  const sold = shelves.items.filter((x) => !x.hidden);

  const order = (next: SectionId[]) => {
    before();
    setSections(next);
    setLast(false);
    keep('home.sections', next);
  };
  const turn = (id: SectionId, on: boolean) => {
    if (!on && sections.length === 1) return (setLast(true), haptic([30, 40, 30]));
    order(on ? [...sections, id] : sections.filter((x) => x !== id));
  };
  const changeFeatured = (patch: Partial<typeof featured>, later = false) => {
    const next = { ...featured, ...patch };
    setFeatured(next);
    keep('home.featured', next, later);
  };
  const changeEditorial = (patch: Partial<typeof editorial>, later = false) => {
    const next = { ...editorial, ...patch };
    setEditorial(next);
    keep('home.editorial', next, later);
  };
  const wrong = (id: SectionId) => LOCALES.some((x) => (id === 'featured' ? lackingWords(featured.title, x.id) || lackingWords(featured.note, x.id, true) : id === 'editorial' && lackingWords(editorial.title, x.id)));
  useEffect(() => {
    const first = ALL.find(wrong);
    if (shake && first && !(open && wrong(open))) setOpen(first);
  }, [shake]);

  const both = { shelves, departments, i18n };
  const [f, e] = [specs['home.featured'].fields, specs['home.editorial'].fields];
  const text = { language, onLanguage: setLanguage, shake, i18n };
  const body: Partial<Record<SectionId, () => ComponentChildren>> = {
    featured: () => (
      <>
        <Texts
          {...text}
          lines={[
            { id: 'title', label: t('settings.home.title'), value: featured.title, max: f.title.max },
            { id: 'note', label: t('settings.home.note'), value: featured.note, max: f.note.max, optional: true },
          ]}
          onInput={(id, value) => changeFeatured({ [id]: value }, true)}
          onLeave={() => leave('home.featured')}
        />
        <Pieces {...both} title={t('settings.home.sections.featured')} unpicked={shown.featured.length ? t('settings.home.unpickedFeatured', { count: shown.featured.length }) : t('settings.home.nothing')} ids={featured.pieces} least={f.pieces.least} most={f.pieces.most} onChange={(pieces) => changeFeatured({ pieces })} />
      </>
    ),
    editorial: () => (
      <>
        <Texts {...text} lines={[{ id: 'title', label: t('settings.home.title'), value: editorial.title, max: e.title.max }]} onInput={(_, title) => changeEditorial({ title }, true)} onLeave={() => leave('home.editorial')} />
        <Pieces {...both} title={t('settings.home.sections.editorial')} unpicked={t('settings.home.unpickedEditorial', { count: e.pieces.least })} ids={editorial.pieces} least={e.pieces.least} most={e.pieces.most} onChange={(pieces) => changeEditorial({ pieces })} />
        <DepartmentField {...both} label={t('settings.home.linkTo')} value={editorial.category} instead={shown.editorialCategory} onChange={(category) => changeEditorial({ category })} />
      </>
    ),
    showcase: () => <DepartmentField {...both} label={t('settings.home.department')} value={showcase} onChange={(id) => (setShowcase(id), keep('home.showcase', id))} />,
  };
  const picked = (ids: string[]) => (ids.length ? t('common.products', { count: ids.length }) : t('settings.home.unpicked'));
  const detail: Record<SectionId, string> = {
    departments: t('settings.home.sections.departmentsText'),
    featured: `${featured.title[locale]?.trim() || t('settings.home.untitled')}, ${picked(featured.pieces)}`,
    brands: t('settings.home.sections.brandsText'),
    editorial: `${editorial.title[locale]?.trim() || t('settings.home.untitled')}, ${picked(editorial.pieces)}`,
    showcase: l(about[showcase]?.label),
  };
  const stage = (
    <PageMap
      sections={sections}
      open={open}
      cover={see(values['home.cover'].image)}
      tiles={values['home.tiles'].map((x) => see(x.image))}
      pieces={{
        departments: departments.flatMap((d) => sold.find((x) => x.category === d.id) ?? []),
        featured: shown.featured,
        editorial: shown.editorial,
        showcase: sold.filter((x) => x.category === shown.showcase),
      }}
      i18n={i18n}
    />
  );
  return (
    <div ref={glide}>
      <Beside stage={stage}>
        <ol class="relative flex flex-col gap-3">
          {[...sections, ...ALL.filter((id) => !sections.includes(id))].map((id) => {
            const at = sections.indexOf(id);
            const on = at >= 0;
            const name = t(`settings.home.sections.${id}`);
            const opened = open === id;
            return (
              <li key={id} data-glide={`card-${id}`} class={`flex flex-col rounded-[1.25rem] border bg-surface p-3.5 transition-[border-color,background-color] duration-(--duration-effects) sm:p-4 ${opened ? 'border-on-surface' : 'border-outline-variant/60'} ${on ? '' : 'border-dashed bg-surface-container-low'}`}>
                <div class="flex items-start gap-3">
                  <span class={`grid size-11 shrink-0 place-items-center rounded-full transition-colors duration-(--duration-effects) ${on ? 'bg-secondary-container text-on-secondary-container' : 'bg-surface-container-high text-on-surface-variant'}`}>
                    <SvgIcon body={icons[specs['home.sections'].icons[id]]} class="size-5.5" />
                  </span>
                  <span class="flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5">
                    <h3 class="text-title-m leading-snug font-medium">{name}</h3>
                    <span class="text-body-m text-on-surface-variant">{on ? detail[id] : t('settings.home.off')}</span>
                  </span>
                  <span class="pt-1.5">
                    <Switch checked={on} label={t('settings.home.show', { name })} onChange={(next) => turn(id, next)} />
                  </span>
                </div>
                {on && (sections.length > 1 || OPENS.includes(id)) && (
                  <div class="flex items-center justify-end gap-2 pt-3 pl-14">
                    {OPENS.includes(id) && (
                      <button type="button" data-ripple aria-expanded={opened} onClick={() => (setOpen(opened ? undefined : id), haptic(6))} class="state-layer press-morph mr-auto inline-flex h-10 items-center gap-1.5 rounded-full border border-outline-variant pr-3 pl-4 text-label-l font-medium">
                        {t('common.edit')}
                        <SvgIcon name="expand-more-rounded" class={`size-5 transition-[rotate] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${opened ? 'rotate-180' : ''}`} />
                      </button>
                    )}
                    {at > 0 && <ToolButton icon="arrow-upward-rounded" label={t('settings.home.up', { name })} onClick={() => (order(movedTo(sections, at, at - 1)), haptic(8))} />}
                    {at < sections.length - 1 && <ToolButton icon="arrow-downward-rounded" label={t('settings.home.down', { name })} onClick={() => (order(movedTo(sections, at, at + 1)), haptic(8))} />}
                  </div>
                )}
                <Reveal open={last && on}>
                  <p class="pt-3 text-body-m text-error" role="alert">
                    {t('settings.home.last')}
                  </p>
                </Reveal>
                {body[id] && (
                  <Reveal open={opened} class="-mx-1.5">
                    {opened && <div class="mx-1.5 mt-4 flex flex-col gap-5 border-t border-outline-variant/60 pt-5">{body[id]!()}</div>}
                  </Reveal>
                )}
              </li>
            );
          })}
        </ol>
      </Beside>
    </div>
  );
}

function HomeSettings({ visit, i18n, onLost, icons, photos, ...data }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
  const shelves = useShelves(visit, data);
  const part = (e: Editor) => {
    const see = (p: HomePhoto) => ('photo' in p ? e.sent[p.photo] : undefined) ?? shelves.see(p);
    return { ...e, shelves, departments: data.departments, about: data.about, see };
  };
  return <SettingsPage page="home" visit={visit} i18n={i18n} onLost={onLost} icons={icons} photos={photos} body={{ opening: (e) => <Opening {...part(e)} />, parts: (e) => <Sections {...part(e)} icons={icons} /> }} />;
}

export default function AdminHome(props: Props) {
  const i18n = useMemo(() => createI18n(props.locale), [props.locale]);
  const [door, knock] = useDoor('settings', i18n);
  if (door.state !== 'in') return <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
  return <HomeSettings {...props} visit={door.visit} i18n={i18n} onLost={() => knock(true)} />;
}
