// A product drawn flat, with a line where one of its measurements is taken. The
// drawings are in src/lib/measure-drawings.ts; the looks in global.css ("Measurements").
import { DRAWN } from '@/lib/measure-drawings';

export function MeasureDrawing({ drawing, active, label, class: className = '' }: { drawing: string; active?: string; label: string; class?: string }) {
  const { shape, seams, lines } = DRAWN[drawing]!;
  const line = active ? lines[active] : undefined;
  return (
    <svg viewBox="0 0 240 200" role="img" aria-label={label} class={`lux-pattern ${className}`}>
      {shape.map((d) => (
        <path key={d} d={d} fill-rule="evenodd" class="lux-pattern-cloth" />
      ))}
      {seams.map((d) => (
        <path key={d} d={d} class="lux-pattern-seam" />
      ))}
      {line && (
        <g key={active}>
          <path d={line.d} class="lux-measure-bed" />
          <path d={line.d} pathLength="1" class="lux-measure" />
          {line.ends?.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="4" class="lux-measure-end" />)}
        </g>
      )}
    </svg>
  );
}
