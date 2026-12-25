// Picking a shade in the platform's own style, instead of the browser's colour
// window: the shades that are ready, and for any other a field of the hue from pale to deep, a rail of hues, and its code.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { hexOf, readHex, toneOf, type Tone } from '@/lib/shade';
import { isGrey } from '@/lib/theme.mjs';
import { Field, haptic, Reveal } from './fields';
import { SvgIcon } from './SvgIcon';

const within = (n: number) => Math.min(1, Math.max(0, n));
/** How far an arrow key goes; with Shift, further. */
const STEP = 0.02;
const FAR = 0.1;

/** Something to drag a point over, by finger, mouse or arrow keys. `x` and `y` go from 0 to 1, from the top left. */
function Drag({ label, said, now, x, y, hex, hue, class: className, onMove }: { label: string; said: string; now: number; x: number; y?: number; hex: string; hue?: string; class: string; onMove: (x: number, y: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const follow = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    onMove(within((e.clientX - r.left) / r.width), within((e.clientY - r.top) / r.height));
  };
  return (
    <div
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(now * 100)}
      aria-valuetext={said}
      style={hue ? { '--hue': hue } : undefined}
      class={`relative cursor-pointer touch-none outline-offset-3 ${className}`}
      onPointerDown={(e) => {
        box.current!.setPointerCapture(e.pointerId);
        follow(e);
      }}
      onPointerMove={(e) => box.current!.hasPointerCapture(e.pointerId) && follow(e)}
      onKeyDown={(e) => {
        const by = e.shiftKey ? FAR : STEP;
        const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key] ?? [];
        if (dx === undefined) return;
        e.preventDefault();
        // On a rail, up and down go along it too.
        if (y === undefined) onMove(within(x + dx - dy!), 0);
        else onMove(within(x + dx), within(y + dy!));
      }}
    >
      <span aria-hidden="true" style={{ left: `${x * 100}%`, top: `${(y ?? 0.5) * 100}%`, backgroundColor: hex }} class="absolute size-7 -translate-1/2 rounded-full border-3 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35),0_2px_6px_rgb(0_0_0/0.35)]" />
    </div>
  );
}

export function ShadePicker({ hex, onPick, i18n: { t } }: { hex: string; onPick: (hex: string) => void; i18n: I18n }) {
  // Kept apart from the code: black and grey have no hue of their own, and the rail should not jump.
  const [tone, setTone] = useState<Tone>(() => toneOf(hex));
  const [code, setCode] = useState(hex);
  const [left, setLeft] = useState(false);
  useEffect(() => {
    if (hexOf(tone) !== hex) setTone(toneOf(hex));
    if (readHex(code) !== hex) setCode(hex);
  }, [hex]);
  const pick = (next: Tone) => {
    setTone(next);
    onPick(hexOf(next));
  };
  const pure = hexOf({ hue: tone.hue, strength: 1, light: 1 });
  return (
    <div class="grid grid-cols-[minmax(0,1fr)] gap-4 @md:grid-cols-[minmax(0,1fr)_11rem]">
      <div class="flex min-w-0 flex-col gap-4">
        <Drag
          label={t('shade.depth')}
          said={hex}
          now={tone.strength}
          x={tone.strength}
          y={1 - tone.light}
          hex={hex}
          hue={pure}
          class="lux-shade h-36 rounded-2xl"
          onMove={(strength, down) => pick({ ...tone, strength, light: 1 - down })}
        />
        <Drag label={t('shade.hue')} said={hex} now={tone.hue / 360} x={tone.hue / 360} hex={pure} class="lux-hues mx-1 h-4 rounded-full" onMove={(x) => pick({ ...tone, hue: x * 359.9 })} />
      </div>
      <div class="flex items-center gap-3 @md:flex-col @md:items-stretch">
        <span aria-hidden="true" style={{ backgroundColor: hex }} class="size-14 shrink-0 rounded-2xl ring-1 ring-on-surface/25 @md:h-auto @md:w-full @md:flex-1" />
        <div class="min-w-0 flex-1 @md:flex-none">
          <Field
            label={t('shade.code')}
            value={code}
            maxLength={7}
            autoComplete="off"
            error={left && !readHex(code) ? t('shade.wrong') : undefined}
            onBlur={() => setLeft(true)}
            onInput={(v) => {
              setCode(v);
              const read = readHex(v);
              if (read) onPick(read);
            }}
          />
        </div>
      </div>
    </div>
  );
}

/** The colour everything of a shop is drawn from: one that is ready, or any other. `atOnce`: picked whole, not on the way to another. */
export function ShadeChoice({ seed, shades, onPick, i18n }: { seed: string; shades: { id: string; hex: string }[]; onPick: (hex: string, atOnce: boolean) => void; i18n: I18n }) {
  const { t } = i18n;
  const ready = shades.find((s) => s.hex === seed.toUpperCase());
  const [open, setOpen] = useState(!ready);
  return (
    <>
      <div role="radiogroup" aria-label={t('settings.shop.themeSeed')} class="grid grid-cols-4 gap-x-2 gap-y-3.5">
        {shades.map((s, i) => {
          const on = s === ready;
          return (
            <button key={s.id} type="button" role="radio" aria-checked={on} onClick={() => (haptic(8), setOpen(false), onPick(s.hex, true))} style={{ animationDelay: `${i * 35}ms` }} class="group flex min-w-0 animate-pop-in flex-col items-center gap-1.5 rounded-2xl outline-offset-4">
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
            <ShadePicker hex={seed.toLowerCase()} onPick={(hex) => onPick(hex, false)} i18n={i18n} />
          </div>
        </Reveal>
      </div>
      <p key={String(isGrey(seed))} class="flex animate-fade-in items-start gap-2 text-body-m text-on-surface-variant">
        <SvgIcon name="info-outline-rounded" class="mt-0.5 size-4.5 shrink-0" />
        {t(isGrey(seed) ? 'settings.brand.grey' : 'settings.brand.drawnFrom')}
      </p>
    </>
  );
}
