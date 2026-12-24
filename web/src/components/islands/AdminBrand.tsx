// The shop's brand, a page of the settings (settings-page.tsx): its name, its
// emblem and the colour everything else is drawn from. A change is a draft
// until it is published.
import { useMemo, useRef, useState } from 'preact/hooks';
import { AccountError } from '@/lib/account';
import { emblemOf, frames, grounds, initials, lettersIn, longestName, longestWord, lookOf, metals, mostLetters, oldNameIn, pictureSmall, shadeOf, shades, type Emblem } from '@/lib/brand';
import { createI18n, type I18n } from '@/lib/i18n';
import { readyPhoto } from '@/lib/photo-file';
import { isGrey } from '@/lib/theme.mjs';
import { Drawn, EmblemStage, LookStage, NameSign } from './brand-visuals';
import { Doorstep, useDoor, type Inside } from './console-ui';
import { Field, haptic, LoadingIndicator, Reveal, Switch } from './fields';
import { SettingsPage, type Editor, type PageProps } from './settings-page';
import { ShadePicker } from './shade-picker';
import { Beside } from './stage';
import { SvgIcon } from './SvgIcon';
import { Notice, Segments } from './ui';

interface Props extends PageProps {
  locale: string;
}
const GROUP = 'text-label-l font-medium text-on-surface-variant';

function Name({ values, keep, leave, sent, shake, i18n }: Editor) {
  const { t, href } = i18n;
  const [name, setName] = useState(values['shop.name']);
  const [word, setWord] = useState(values['shop.wordmark'] ?? '');
  const [left, setLeft] = useState(false);
  const wrong = !name.trim();
  const old = oldNameIn(values['shop.description'], name);
  const shown = name.trim() || t('settings.brand.unnamed');
  return (
    <Beside stage={<NameSign name={shown} word={word.trim() || shown} svg={emblemOf(values['shop.emblem'], values['shop.themeSeed'], sent)} i18n={i18n} />}>
      <Field
        label={t('settings.shop.name')}
        icon="storefront-outline-rounded"
        value={name}
        maxLength={longestName}
        autoComplete="off"
        required
        hint={t('settings.brand.nameHint')}
        error={wrong && (left || shake > 0) ? t('settings.brand.nameMissing') : undefined}
        shake={wrong ? shake : 0}
        onBlur={() => (setLeft(true), leave('shop.name'))}
        onInput={(v) => (setName(v), keep('shop.name', v, true))}
      />
      {old && !wrong && (
        <Notice>
          {t('settings.brand.oldName', { name: old })}{' '}
          <a href={href('/admin/settings/')} class="font-medium underline decoration-current/40 underline-offset-4 hover:decoration-current">
            {t('settings.brand.changeIt')}
          </a>
        </Notice>
      )}
      <Field
        label={t('settings.brand.word')}
        value={word}
        maxLength={longestWord}
        autoComplete="off"
        hint={t('settings.brand.wordHint')}
        onBlur={() => leave('shop.wordmark')}
        onInput={(v) => (setWord(v), keep('shop.wordmark', v, true))}
      />
    </Beside>
  );
}

const SPRING = 'duration-(--duration-spatial-fast) ease-(--ease-spatial-fast)';
/** One of several to choose from, which grows rounder once it is chosen. */
const TILE = `state-layer press-morph group animate-pop-in rounded-[1.25rem] border border-outline-variant/70 bg-surface transition-[border-radius,border-color,background-color] ${SPRING} aria-checked:rounded-[2rem] aria-checked:border-on-surface aria-checked:bg-secondary-container aria-checked:text-on-secondary-container aria-checked:ring-1 aria-checked:ring-on-surface`;
const SOURCES = ['drawn', 'letters', 'photo'] as const;
type Source = (typeof SOURCES)[number];
const sourceOf = (e: Emblem | null): Source => (!e ? 'drawn' : 'letters' in e ? 'letters' : 'photo');

/** Where the shop's own logo is sent, or changed for another. */
function Logo({ picture, onSent, send, i18n: { t } }: { picture?: string; onSent: (photo: string, small: boolean) => void } & Pick<Editor, 'send' | 'i18n'>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const post = async (file: File) => {
    setError('');
    setBusy(true);
    try {
      const ready = await readyPhoto(file, true);
      if (!ready) throw new AccountError('products.error.unreadable');
      onSent(await send(ready.blob), Math.min(ready.width, ready.height) < pictureSmall);
      haptic([10, 40, 10]);
    } catch (e) {
      setError(t(e instanceof AccountError ? e.key : 'products.error.photo'));
      haptic([30, 40, 30]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="flex flex-col gap-3">
      <input ref={input} type="file" accept="image/*" class="sr-only" tabIndex={-1} aria-label={t('settings.brand.sendLogo')} onChange={(e) => {
        const file = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (file) void post(file);
      }} />
      <button type="button" data-ripple disabled={busy} onClick={() => input.current?.click()} class="state-layer press-morph flex min-h-20 items-center gap-4 rounded-[1.25rem] border border-dashed border-outline p-3 text-left">
        <span class="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl bg-surface-container">
          {busy ? <LoadingIndicator class="size-8" label={t('products.edit.sending')} /> : picture ? <img src={picture} alt="" class="size-full object-contain" /> : <SvgIcon name="add-photo-alternate-outline-rounded" class="size-7" />}
        </span>
        <span class="flex min-w-0 flex-col gap-0.5">
          <span class="text-body-l font-medium">{t(picture ? 'settings.brand.otherLogo' : 'settings.brand.sendLogo')}</span>
          <span class="text-body-m text-on-surface-variant">{t('settings.brand.logoHint')}</span>
        </span>
      </button>
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}

function EmblemPart({ values, keep, leave, send, sent, shake, i18n }: Editor) {
  const { t } = i18n;
  const kept = values['shop.emblem'];
  const seed = values['shop.themeSeed'];
  const [source, setSource] = useState<Source>(sourceOf(kept));
  const [look, setLook] = useState({ frame: kept?.frame ?? frames[0]!, ground: kept?.ground ?? grounds[0]!, metal: kept?.metal ?? metals[0]! });
  const [written, setLetters] = useState(kept && 'letters' in kept ? kept.letters : undefined);
  /** Until some are written, those of the name, which may be changing too. */
  const letters = written ?? initials(values['shop.name']);
  const [photo, setPhoto] = useState(kept && 'photo' in kept ? kept.photo : '');
  const [fill, setFill] = useState(kept && 'photo' in kept ? kept.fill : false);
  const [small, setSmall] = useState(false);
  const [left, setLeft] = useState(false);

  type Choice = { source: Source; look: typeof look; letters: string; photo: string; fill: boolean };
  const now: Choice = { source, look, letters, photo, fill };
  const made = (c: Choice): Emblem | null => (c.source === 'drawn' ? null : c.source === 'letters' ? { ...c.look, letters: c.letters } : { ...c.look, photo: c.photo, fill: c.fill });
  /** Shows a choice, and keeps it once there is something to keep. */
  const choose = (more: Partial<Choice>, later = false) => {
    const next = { ...now, ...more };
    if (more.letters !== undefined || next.source === 'letters') setLetters(next.letters);
    setSource(next.source);
    setLook(next.look);
    setPhoto(next.photo);
    setFill(next.fill);
    // Until a logo is sent, the shop keeps the emblem it has.
    if (next.source !== 'photo' || next.photo) keep('shop.emblem', made(next), later);
  };
  const dress = (more: Partial<typeof look>) => (haptic(6), choose({ look: { ...look, ...more } }));
  const empty = source === 'letters' && !letters;
  const waiting = source === 'photo' && !photo;
  const drawing = (over: Partial<typeof look> = {}) => emblemOf(waiting ? { ...look, ...over, letters: initials(values['shop.name']) || '&' } : made({ ...now, look: { ...look, ...over } }), seed, sent);

  return (
    <Beside stage={<EmblemStage svg={waiting ? emblemOf(kept, seed, sent) : drawing()} i18n={i18n} />}>
      <div role="radiogroup" aria-label={t('settings.section.emblem')} class="grid grid-cols-3 gap-2.5 sm:gap-3">
        {SOURCES.map((id, i) => {
          const at = { ...now, source: id };
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={id === source}
              data-ripple
              onClick={() => (haptic(6), choose(at))}
              style={{ animationDelay: `${i * 45}ms` }}
              class={`${TILE} flex min-w-0 flex-col items-center gap-2.5 px-2 pt-4 pb-3 text-center`}
            >
              <span class={`grid size-16 place-items-center transition-[scale] @xl:size-20 ${SPRING} group-hover:scale-105 group-aria-checked:scale-105`}>
                {id === 'photo' && !photo ? (
                  <span class="grid size-14 place-items-center rounded-full border border-dashed border-outline @xl:size-17">
                    <SvgIcon name="add-photo-alternate-outline-rounded" class="size-6.5" />
                  </span>
                ) : (
                  <Drawn svg={emblemOf(made(at), seed, sent)} id={`source-${id}`} class="size-full" />
                )}
              </span>
              <span class="text-label-l font-medium">{t(`settings.brand.source.${id}`)}</span>
            </button>
          );
        })}
      </div>
      {source === 'drawn' && <p class="animate-fade-in text-body-m text-on-surface-variant">{t('settings.brand.drawnText')}</p>}
      {source === 'letters' && (
        <Field
          label={t('settings.brand.letters')}
          value={letters}
          maxLength={mostLetters * 2}
          autoComplete="off"
          required
          hint={t('settings.brand.lettersHint', { count: mostLetters })}
          error={empty && (left || shake > 0) ? t('settings.brand.lettersMissing') : undefined}
          shake={empty ? shake : 0}
          onBlur={() => (setLeft(true), leave('shop.emblem'))}
          onInput={(v) => choose({ letters: lettersIn(v) }, true)}
        />
      )}
      {source === 'photo' && (
        <>
          {/* Most logos are drawn for white paper, so the first one starts on light. */}
          <Logo picture={sent[photo]} send={send} i18n={i18n} onSent={(id, tiny) => (setSmall(tiny), choose({ photo: id, ...(photo ? {} : { look: { ...look, ground: 'light' } }) }))} />
          {small && <Notice tone="info">{t('settings.brand.logoSmall', { size: pictureSmall })}</Notice>}
          {photo && (
            <div class="flex items-center justify-between gap-4 rounded-2xl bg-surface-container-low py-2.5 pr-3 pl-4">
              <span class="text-body-m">{t('settings.brand.fill')}</span>
              <Switch checked={fill} label={t('settings.brand.fill')} onChange={(on) => choose({ fill: on })} />
            </div>
          )}
        </>
      )}
      {source !== 'drawn' && !waiting && (
        <div class="flex animate-rise-in flex-col gap-5">
          <div class="flex flex-col gap-2.5">
            <h3 class={GROUP}>{t('settings.brand.frame')}</h3>
            <div role="radiogroup" aria-label={t('settings.brand.frame')} class="grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] @xl:grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-2.5">
              {frames.map((frame, i) => {
                const on = frame === look.frame;
                return (
                  <button
                    key={frame}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    aria-label={t(`settings.brand.frame.${frame}`)}
                    data-tooltip={t(`settings.brand.frame.${frame}`)}
                    data-ripple
                    onClick={() => dress({ frame })}
                    style={{ animationDelay: `${i * 35}ms` }}
                    class={`${TILE} grid aspect-square place-items-center`}
                  >
                    <Drawn svg={drawing({ frame })} id={`frame-${frame}`} class={`size-12 transition-[scale] ${SPRING} group-hover:scale-108 group-aria-checked:scale-108`} />
                  </button>
                );
              })}
            </div>
          </div>
          <div class="flex flex-wrap gap-x-8 gap-y-5">
            <div class="flex min-w-0 flex-col gap-2.5">
              <h3 class={GROUP}>{t('settings.brand.metal')}</h3>
              <Segments label={t('settings.brand.metal')} value={look.metal} onChange={(metal) => dress({ metal })} options={metals.map((id) => ({ id, label: t(`settings.brand.metal.${id}`) }))} />
            </div>
            <div class="flex min-w-0 flex-col gap-2.5">
              <h3 class={GROUP}>{t('settings.brand.ground')}</h3>
              <Segments label={t('settings.brand.ground')} value={look.ground} onChange={(ground) => dress({ ground })} options={grounds.map((id) => ({ id, label: t(`theme.${id}`) }))} />
            </div>
          </div>
        </div>
      )}
    </Beside>
  );
}

function Colour({ values, keep, sent, photo, i18n }: Editor & { photo?: string }) {
  const { t } = i18n;
  const [seed, setSeed] = useState(values['shop.themeSeed']);
  const [open, setOpen] = useState(!shadeOf(seed));
  /** Chosen at once, so the new colours wash over the shop instead of following a finger. */
  const [wash, setWash] = useState(false);
  const look = useMemo(() => lookOf(seed), [seed]);
  const pick = (hex: string, atOnce: boolean) => {
    setWash(atOnce);
    setSeed(hex.toUpperCase());
    keep('shop.themeSeed', hex, !atOnce);
  };
  const ready = shadeOf(seed);
  const svg = emblemOf(values['shop.emblem'], seed, sent);
  return (
    <Beside stage={<LookStage look={look} seed={seed} wash={wash} svg={svg} word={values['shop.wordmark'] ?? values['shop.name']} photo={photo} i18n={i18n} />}>
      <div role="radiogroup" aria-label={t('settings.shop.themeSeed')} class="grid grid-cols-4 gap-x-2 gap-y-3.5">
        {shades.map((s, i) => {
          const on = s === ready;
          return (
            <button key={s.id} type="button" role="radio" aria-checked={on} onClick={() => (haptic(8), setOpen(false), pick(s.hex, true))} style={{ animationDelay: `${i * 35}ms` }} class="group flex min-w-0 animate-pop-in flex-col items-center gap-1.5 rounded-2xl outline-offset-4">
              <span
                data-ripple
                style={{ backgroundColor: s.hex }}
                class="state-layer grid size-14 place-items-center overflow-clip rounded-full text-white ring-1 ring-on-surface/15 ring-offset-0 ring-offset-surface transition-[border-radius,box-shadow] duration-(--duration-spatial) ease-(--ease-spatial-fast) group-aria-checked:rounded-[1.1rem] group-aria-checked:ring-2 group-aria-checked:ring-on-surface group-aria-checked:ring-offset-3"
              >
                {on && <SvgIcon name="check-rounded" class="size-6 animate-pop-in" />}
              </span>
              <span class="max-w-full truncate text-label-m group-aria-checked:font-medium">{t(`settings.brand.shade.${s.id}`)}</span>
            </button>
          );
        })}
      </div>
      <div class="flex flex-col rounded-[1.25rem] border border-outline-variant/60">
        <button type="button" data-ripple aria-expanded={open} onClick={() => (setOpen(!open), haptic(6))} class="state-layer press-morph flex min-h-14 items-center gap-3 rounded-[1.25rem] px-4 text-left text-body-l font-medium">
          <span aria-hidden="true" class="lux-hues size-7 rounded-full" />
          <span class="min-w-0 flex-1">{t('settings.brand.another')}</span>
          {!ready && <span class="text-body-m text-on-surface-variant lining-nums">{seed}</span>}
          <SvgIcon name="expand-more-rounded" class={`size-6 transition-[rotate] duration-(--duration-spatial-fast) ease-(--ease-spatial-fast) ${open ? 'rotate-180' : ''}`} />
        </button>
        <Reveal open={open}>
          <div class="@container p-4 pt-2">
            <ShadePicker hex={seed.toLowerCase()} onPick={(hex) => pick(hex, false)} i18n={i18n} />
          </div>
        </Reveal>
      </div>
      <p key={String(isGrey(seed))} class="flex animate-fade-in items-start gap-2 text-body-m text-on-surface-variant">
        <SvgIcon name="info-outline-rounded" class="mt-0.5 size-4.5 shrink-0" />
        {t(isGrey(seed) ? 'settings.brand.grey' : 'settings.brand.drawnFrom')}
      </p>
    </Beside>
  );
}

function BrandSettings({ visit, i18n, onLost, icons, photos }: Props & { visit: Inside; i18n: I18n; onLost: () => void }) {
  return <SettingsPage page="brand" visit={visit} i18n={i18n} onLost={onLost} icons={icons} photos={photos} body={{ name: (e) => <Name {...e} />, emblem: (e) => <EmblemPart {...e} />, colour: (e) => <Colour {...e} photo={photos[0]} /> }} />;
}

export default function AdminBrand(props: Props) {
  const i18n = useMemo(() => createI18n(props.locale), [props.locale]);
  const [door, knock] = useDoor('settings', i18n);
  if (door.state !== 'in') return <Doorstep door={door} i18n={i18n} onRetry={() => knock(true)} />;
  return <BrandSettings {...props} visit={door.visit} i18n={i18n} onLost={() => knock(true)} />;
}
