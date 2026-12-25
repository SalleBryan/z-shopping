// An order paid in two parts, one online before it leaves and the rest to the
// courier: how much each is, and which of them is in. Shown while choosing it,
// on the order, and to the shop when it decides how much to ask for first.
import type { ComponentChildren } from 'preact';
import { SvgIcon } from './SvgIcon';

interface Part {
  title: string;
  detail?: string;
  amount: string;
  /** Already paid. */
  done?: boolean;
}

export function TwoParts({ now, later, share, children }: { now: Part; later: Part; /** How much of it all the first part is, from 0 to 1. */ share: number; children?: ComponentChildren }) {
  const rows = [
    { ...now, icon: 'lock-outline-rounded', at: 'top-10 bottom-0' },
    { ...later, icon: 'package-2-outline-rounded', at: undefined },
  ] as const;
  return (
    <div class="@container flex flex-col gap-4 rounded-2xl bg-surface-container-low p-4 text-on-surface">
      <span aria-hidden="true" class="block h-1.5 overflow-clip rounded-full bg-surface-container-highest">
        <span class="lux-meter block h-full rounded-full bg-brand" style={{ '--meter': Math.max(0.04, Math.min(1, share)) }} />
      </span>
      <ol class="flex flex-col">
        {rows.map(({ title, detail, amount, done, icon, at }, i) => (
          <li key={icon} class="relative flex animate-rise-in items-start gap-3 not-last:pb-4" style={{ animationDelay: `${i * 80}ms` }}>
            {at && <span aria-hidden="true" class={`absolute left-4.5 w-px bg-brand/50 ${at}`} />}
            <span class={`grid size-9 shrink-0 place-items-center rounded-full ${done ? 'bg-inverse-surface text-inverse-on-surface' : 'bg-surface text-on-surface'}`}>
              <SvgIcon key={String(done)} name={done ? 'check-rounded' : icon} class="size-4.5 animate-pop-in" />
            </span>
            <span class="flex min-h-9 min-w-0 flex-1 flex-col justify-center gap-x-4 @xs:flex-row @xs:items-center @xs:justify-between">
              <span class="flex min-w-0 flex-col">
                <span class="text-body-m font-medium">{title}</span>
                {detail && <span class="text-label-m text-on-surface-variant">{detail}</span>}
              </span>
              <span key={amount} class="animate-fade-in font-display text-title-l whitespace-nowrap lining-nums tabular-nums">{amount}</span>
            </span>
          </li>
        ))}
      </ol>
      {children}
    </div>
  );
}
