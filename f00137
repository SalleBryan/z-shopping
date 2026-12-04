// Small hand-made charts for the account dashboard: a ring of spend by
// category and a line of recent order totals. Both draw themselves in once
// mounted (and again when their data changes), and sit on the dark stats panel.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

/** True one frame after the data changes, so CSS transitions can run from zero. */
function useDrawn(signature: string) {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    setDrawn(false);
    const id = requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true)));
    return () => cancelAnimationFrame(id);
  }, [signature]);
  return drawn;
}

export interface Slice {
  id: string;
  label: string;
  value: number;
  display: string;
}

const CHART_COLOURS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)'];

export function Donut({ slices, centre, caption, empty }: { slices: Slice[]; centre: string; caption: string; empty: string }) {
  const total = slices.reduce((n, s) => n + s.value, 0);
  const drawn = useDrawn(slices.map((s) => `${s.id}:${s.value}`).join());
  const gap = slices.length > 1 ? 1.2 : 0;
  let offset = 0;
  return (
    <div class="flex flex-wrap items-center gap-6">
      <div class="@container relative size-40 shrink-0">
        <svg viewBox="0 0 120 120" class="size-full -rotate-90" aria-hidden="true">
          <circle cx="60" cy="60" r="48" fill="none" stroke="rgb(255 255 255 / 0.08)" stroke-width="12" />
          {total > 0 &&
            slices.map((s, i) => {
              const pct = (s.value / total) * 100;
              const arc = Math.max(0, pct - gap);
              const start = offset;
              offset += pct;
              return (
                <circle
                  key={s.id}
                  cx="60"
                  cy="60"
                  r="48"
                  fill="none"
                  pathLength={100}
                  stroke={CHART_COLOURS[i % CHART_COLOURS.length]}
                  stroke-width="12"
                  stroke-linecap="round"
                  stroke-dasharray={drawn ? `${arc} ${100 - arc}` : `0 100`}
                  stroke-dashoffset={-start}
                  class="transition-[stroke-dasharray] duration-1000 ease-(--ease-spatial)"
                  style={{ transitionDelay: `${i * 120}ms` }}
                />
              );
            })}
        </svg>
        {/* The total scales to the ring's opening, so a long figure (XAF 718,273) never crosses the ring. */}
        <div class="absolute inset-[16%] grid place-content-center text-center">
          <span class="font-display text-[length:min(var(--text-headline-s),11cqi)] leading-tight whitespace-nowrap lining-nums tabular-nums">{centre}</span>
          <span class="text-label-m tracking-[0.16em] text-on-night/60 uppercase">{caption}</span>
        </div>
      </div>
      {total === 0 ? (
        <p class="text-body-m text-on-night/70">{empty}</p>
      ) : (
        // Two lines per entry (name and share, then the amount), so neither ever
        // squeezes the other however long the currency makes the figure.
        <ul class="flex min-w-[10rem] flex-1 flex-col gap-3">
          {slices.map((s, i) => (
            <li key={s.id} class="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 text-body-m">
              <span class="size-2.5 shrink-0 rounded-full" style={{ background: CHART_COLOURS[i % CHART_COLOURS.length] }} />
              <span class="truncate text-on-night/80">{s.label}</span>
              <span class="text-label-m tabular-nums text-on-night/60">{Math.round((s.value / total) * 100)}%</span>
              <span class="col-start-2 col-end-4 font-medium whitespace-nowrap tabular-nums">{s.display}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export interface Point {
  id: string;
  value: number;
  display: string;
  label: string;
}

/** A line of values with a soft fill, a dot and a value tag on each point. */
/**
 * Lift any value tag that would touch one placed before it so it sits just
 * above it. Measured from layout boxes (not transforms), so it works mid-animation
 * and again whenever the chart is resized.
 */
function useUnstackedTags(box: { current: HTMLDivElement | null }, signature: string) {
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const place = () => {
      const tags = [...root.querySelectorAll<HTMLElement>('[data-tag]')];
      tags.forEach((t) => (t.style.bottom = ''));
      const placed: { left: number; right: number; top: number; bottom: number }[] = [];
      for (const t of tags) {
        const dot = t.parentElement!;
        const w = t.offsetWidth;
        const shift = t.dataset.tag === 'centre' ? -w / 2 : 0;
        let r = { left: dot.offsetLeft + t.offsetLeft + shift, right: 0, top: dot.offsetTop + t.offsetTop, bottom: 0 };
        r = { ...r, right: r.left + w, bottom: r.top + t.offsetHeight };
        let lift = 0;
        for (let guard = 0; guard < placed.length + 1; guard++) {
          const hit = placed.find((p) => r.left < p.right + 4 && p.left < r.right + 4 && r.top - lift < p.bottom + 2 && p.top < r.bottom - lift + 2);
          if (!hit) break;
          lift = r.bottom - hit.top + 4;
        }
        if (lift) t.style.bottom = `${parseFloat(getComputedStyle(t).bottom) + lift}px`;
        placed.push({ ...r, top: r.top - lift, bottom: r.bottom - lift });
      }
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(root);
    return () => ro.disconnect();
  }, [signature]);
}

export function Sparkline({ points, empty }: { points: Point[]; empty: string }) {
  const signature = points.map((p) => `${p.id}:${p.value}:${p.display}`).join();
  const drawn = useDrawn(signature);
  const plot = useRef<HTMLDivElement>(null);
  useUnstackedTags(plot, signature);
  if (points.length === 0) return <p class="text-body-m text-on-night/70">{empty}</p>;
  const max = Math.max(...points.map((p) => p.value), 1);
  const min = Math.min(...points.map((p) => p.value));
  const span = max - min || max;
  // Positions in percent of the plot area; the top 40% is left for the tags,
  // which lift above one another where they would touch.
  const at = points.map((p, i) => ({
    ...p,
    x: points.length === 1 ? 50 : 6 + (i / (points.length - 1)) * 88,
    y: 92 - ((p.value - min) / span) * 50,
  }));
  const line = at.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
  const area = `${line} L${at[at.length - 1]!.x} 100 L${at[0]!.x} 100 Z`;
  return (
    <div class="flex flex-col gap-2">
      <div ref={plot} class="relative h-36">
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="absolute inset-0 size-full overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id="spark-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0" stop-color="var(--chart-1)" stop-opacity="0.35" />
              <stop offset="1" stop-color="var(--chart-1)" stop-opacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill="url(#spark-fill)" class={`transition-opacity duration-700 ${drawn ? 'opacity-100' : 'opacity-0'}`} />
          <path
            d={line}
            fill="none"
            stroke="var(--chart-1)"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
            stroke-linejoin="round"
            pathLength={1}
            stroke-dasharray="1"
            stroke-dashoffset={drawn ? 0 : 1}
            class="transition-[stroke-dashoffset] duration-1000 ease-(--ease-spatial)"
          />
        </svg>
        {at.map((p, i) => (
          <span key={p.id} class="absolute" style={{ left: `${p.x}%`, top: `${p.y}%` }}>
            <span
              data-tag={p.x < 18 ? 'start' : p.x > 82 ? 'end' : 'centre'}
              class={`absolute bottom-3 ${p.x < 18 ? '-left-1.5' : p.x > 82 ? '-right-1.5' : 'left-1/2 -translate-x-1/2'} rounded-md border border-white/15 bg-white/10 px-2 py-0.5 text-label-m font-medium whitespace-nowrap tabular-nums backdrop-blur transition-[opacity,translate] duration-500 ease-(--ease-spatial) ${drawn ? 'opacity-100' : 'translate-y-2 opacity-0'}`}
              style={{ transitionDelay: `${400 + i * 90}ms` }}
            >
              {p.display}
            </span>
            <span
              class={`absolute -top-1.5 -left-1.5 size-3 rounded-full border-2 border-night bg-(--chart-1) transition-[scale] duration-300 ease-(--ease-spatial-fast) ${drawn ? 'scale-100' : 'scale-0'}`}
              style={{ transitionDelay: `${300 + i * 90}ms` }}
            />
          </span>
        ))}
      </div>
      <div class="relative h-5">
        {at.map((p) => (
          <span key={p.id} class="absolute -translate-x-1/2 text-label-m whitespace-nowrap text-on-night/60" style={{ left: `${p.x}%` }}>
            {p.label}
          </span>
        ))}
      </div>
    </div>
  );
}
