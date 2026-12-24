// Picking a shade in the platform's own style, instead of the browser's colour
// window: a field of the hue from pale to deep, a rail of hues, and its code.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { hexOf, readHex, toneOf, type Tone } from '@/lib/shade';
import { Field } from './fields';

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
