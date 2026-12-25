// What delivery looks like, drawn from the shop's own areas: how far each one
// is in working days, the parcel an address would get, and what each way to
// pay is. The looks are in global.css ("Management pages").
import type { ComponentChildren } from 'preact';
import { addWorkingDays, weekendOf } from '@/lib/delivery';
import type { DeliveryArea, DeliveryOption, Place } from '@/lib/delivery-areas';
import { areaName, dayMarks, reach, type Regions } from '@/lib/delivery-draft';
import type { I18n } from '@/lib/i18n';
import { icons } from '@/lib/icons';
import { forGuests, paymentMethod, type PaymentOffer, type ShopPayment } from '@/lib/payments';
import { shop } from '@/lib/shop';
import { Flag } from './country-picker';
import { Emblem, LABEL, Stage, useSeen } from './stage';
import { SvgIcon } from './SvgIcon';

/** The map's own units: its half width, where the first and the last mark are. */
const HALF = 100;
const NEAR = 48;
const FAR = 88;
/** How long the wave that leaves the shop takes to come again, how much of that it travels, and from where to where. */
const WAVE = { every: 6, travels: 0.4, from: 24, to: 98 };
/** With more areas than this around the shop, each is drawn smaller. */
const MANY = 14;
/** Where something stands, in the map's units, a turn (in degrees) and a distance away from the shop. */
const at = (turn: number, out: number) => [Math.cos((turn * Math.PI) / 180) * out, Math.sin((turn * Math.PI) / 180) * out] as const;

/** A Material 3 Expressive shape, as an outline every other one can morph into: a circle with this many soft waves around it. */
const shape = (waves: number, deep: number) =>
  `polygon(${Array.from({ length: 90 }, (_, i) => {
    const [x, y] = at(i * 4, 50 - deep + deep * Math.cos((i * 4 * waves * Math.PI) / 180));
    return `${(50 + x).toFixed(1)}% ${(50 + y).toFixed(1)}%`;
  }).join(',')})`;
/** The cookies, the clover and the sunny shape of the Material 3 set. */
const SHAPES = { '--cookie': shape(9, 2.2), '--clover': shape(4, 7), '--sunny': shape(8, 3.6), '--cookie-12': shape(12, 2.6) };

/** The shop in the middle and each area around it, farther out the more working days it takes. */
export function ReachMap({ areas, chosen, onGo, regions, i18n }: { areas: DeliveryArea[]; /** The area to send a parcel to. */ chosen?: string; onGo: (id: string) => void; regions?: Regions; i18n: I18n }) {
  const { t } = i18n;
  const [ref, seen] = useSeen();
  const days = areas.map(reach);
  const marks = dayMarks(Math.max(1, ...days.map((d) => d ?? 0)));
  const most = marks.at(-1)!;
  const step = (FAR - NEAR) / Math.max(1, marks.length - 1);
  // The rings are as far apart as each other, whatever number of days lies between them.
  const far = (d: number) => {
    const i = marks.findIndex((m) => d <= m);
    if (i < 0) return FAR;
    if (i === 0) return marks.length === 1 ? FAR : NEAR;
    return NEAR + step * (i - 1 + (d - marks[i - 1]!) / (marks[i]! - marks[i - 1]!));
  };
  const spots = areas.map((area, i) => ({ area, days: days[i], turn: -90 + (i * 360) / areas.length, out: far(days[i] ?? most) }));
  const goal = spots.find((s) => s.area.id === chosen);
  // The days are written on each ring where they are clear of every area and of each other. Words are wide: across counts for less than down.
  const labels: (readonly [number, number])[] = [];
  for (const m of marks) {
    const taken = [...labels, ...spots.map((s) => at(s.turn, s.out))];
    const free = (turn: number) => Math.min(...taken.map(([x, y]) => Math.hypot((at(turn, far(m))[0] - x) * 0.6, at(turn, far(m))[1] - y)));
    labels.push(at(Array.from({ length: 72 }, (_, i) => 90 + i * 5).reduce((best, turn) => (free(turn) > free(best) + 0.5 ? turn : best)), far(m)));
  }
  const small = areas.length > MANY;
  return (
    <section class="lux-stats relative isolate flex flex-col gap-3 overflow-clip rounded-[1.5rem] p-4 text-on-surface scheme-dark sm:p-5">
      <h2 class={`${LABEL} text-brand`}>{t('areas.map')}</h2>
      <div ref={ref} style={{ ...SHAPES, '--every': `${WAVE.every}s` }} class="relative mx-auto mb-auto aspect-square w-full max-w-72">
        <svg viewBox={`${-HALF} ${-HALF} ${2 * HALF} ${2 * HALF}`} aria-hidden="true" class="absolute inset-0 size-full overflow-visible">
          {marks.map((d, i) => (
            <g key={d} class="lux-reach" style={{ '--d': i }}>
              <circle r={far(d)} fill="none" stroke="currentColor" stroke-opacity="0.22" stroke-dasharray={i % 2 ? '1.5 3' : undefined} stroke-width="0.6" class={i % 2 ? 'lux-drift' : undefined} />
            </g>
          ))}
          {seen && <circle r={WAVE.to} fill="none" stroke="var(--color-brand)" stroke-width="1.5" vector-effect="non-scaling-stroke" class="lux-wave" style={{ '--from': WAVE.from / WAVE.to }} />}
          {goal && seen && (
            <g key={`${goal.area.id}-${goal.out}`} transform={`rotate(${goal.turn})`} style={{ '--to': `${goal.out - 38}px` }}>
              <line x1={24} x2={goal.out - 12} y1="0" y2="0" stroke="var(--color-brand)" stroke-width="1" stroke-dasharray="3 2.5" class={goal.days === undefined ? 'opacity-40' : 'lux-path'} />
              {goal.days !== undefined && (
                <g class="lux-sent">
                  <rect x={22} y="-3.5" width="7" height="7" rx="1.2" fill="var(--color-brand)" />
                </g>
              )}
            </g>
          )}
        </svg>
        {marks.map((d, i) => (
          <span key={d} aria-hidden="true" class="absolute -translate-1/2 rounded-full bg-(--panel-2) px-1.5 text-label-s whitespace-nowrap text-on-surface/80" style={{ left: `${50 + labels[i]![0] / 2}%`, top: `${50 + labels[i]![1] / 2}%` }}>
            {t('areas.days', { count: d })}
          </span>
        ))}
        <span class="absolute top-1/2 left-1/2 grid size-14 -translate-1/2 place-items-center">
          <span class="lux-seal-shape lux-portrait-ring absolute inset-0" />
          <span class="lux-seal-shape absolute inset-0.5 bg-(--panel-2)" />
          <Emblem id="reach" class="relative size-7" />
        </span>
        {spots.map(({ area, days: d, turn, out }, i) => {
          const [x, y] = at(turn, out);
          const name = areaName(area, i18n, regions);
          const said = `${name}: ${d === undefined ? t('areas.notServed') : t('areas.days', { count: d })}`;
          const here = area.id === chosen;
          return (
            <button
              key={area.id}
              type="button"
              aria-pressed={here}
              aria-label={said}
              data-tooltip={said}
              onClick={() => onGo(area.id)}
              style={{ left: `${50 + x / 2}%`, top: `${50 + y / 2}%`, '--i': i }}
              class={`lux-spot absolute grid ${small ? 'size-6' : 'size-9'} -translate-1/2 place-items-center rounded-full transition-[left,top,scale] duration-(--duration-spatial) ease-(--ease-spatial) focus-visible:outline-2 focus-visible:outline-brand ${here ? 'z-10 scale-120' : 'hover:scale-110'}`}
            >
              {here && <span aria-hidden="true" class={`lux-halo absolute ${small ? '-inset-0.5' : '-inset-px'} bg-brand`} />}
              <span
                style={{ '--after': `${(WAVE.every * WAVE.travels * (out - WAVE.from)) / (WAVE.to - WAVE.from)}s` }}
                class={`relative grid ${small ? 'size-5' : 'size-7'} place-items-center rounded-full shadow-[0_3px_10px_rgb(0_0_0/0.45)] ${d === undefined ? 'opacity-45 grayscale' : seen ? 'lux-reached' : ''}`}
              >
                <Flag code={area.countries === '*' ? undefined : area.countries[0]} size={`${small ? 'size-5' : 'size-7'} ring-0! ring-offset-0!`} />
              </span>
            </button>
          );
        })}
      </div>
      {goal && (
        <p key={goal.area.id} aria-live="polite" class="flex animate-fade-in items-baseline justify-between gap-3 border-t border-on-surface/15 pt-3">
          <span class="min-w-0 font-display text-title-l leading-tight wrap-anywhere">{areaName(goal.area, i18n, regions)}</span>
          <span class="shrink-0 text-body-m text-brand">{goal.days === undefined ? t('areas.notServed') : t('areas.days', { count: goal.days })}</span>
        </p>
      )}
      <p class="text-body-m text-on-surface-variant">{t('areas.map.text')}</p>
    </section>
  );
}

/** The label on the parcel: where it goes, how it can get there, when and for how much, as at checkout. */
export function ParcelLabel({ to, name, options, ways, basket, icons, i18n, none }: {
  to: Place;
  /** The place, as people write it. */
  name: string;
  options: DeliveryOption[];
  ways: PaymentOffer[];
  basket: number;
  icons: Record<string, string>;
  i18n: I18n;
  /** What to do about a place the shop does not deliver to. */
  none: ComponentChildren;
}) {
  const { t, l, money, intl } = i18n;
  const cash = (n: number) => money(String(n), shop.currency);
  const day = new Intl.DateTimeFormat(intl, { weekday: 'short', day: 'numeric', month: 'short' });
  const on = (days: number) => day.format(addWorkingDays(new Date(), days, weekendOf(to.country)));
  return (
    <Stage label={t('settings.sees')}>
      <div key={name + options.length} class="lux-paper-shadow mx-auto w-full max-w-md animate-rise-in">
        <div class="relative flex flex-col gap-3.5 overflow-clip rounded-xl bg-surface-container-lowest px-4 pt-4 pb-4 text-on-surface scheme-light sm:px-5">
          <span aria-hidden="true" class="flex items-center gap-2.5 border-b border-brand/50 pb-3">
            <Emblem id="label" class="size-7" />
            <span class="lux-stitch h-px flex-1" />
            <SvgIcon name={options.length ? 'local-shipping-outline-rounded' : 'block-rounded'} class="size-5 text-on-surface-variant" />
            <span class="lux-stitch h-px flex-1" />
            <Flag code={to.country} size="size-7" />
          </span>
          <p class="font-display text-headline-s leading-tight wrap-anywhere">{name}</p>
          {options.length ? (
            <ul class="flex flex-col gap-3" aria-live="polite">
              {options.map(({ method, days, cost, freeOver }) => (
                <li key={method.id} class="flex items-start gap-3">
                  <span class="grid size-9 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface-variant">
                    <SvgIcon body={icons[method.icon]} class="size-5" />
                  </span>
                  <span class="flex min-w-0 flex-1 flex-col text-body-m">
                    <span class="font-medium">{l(method.label)}</span>
                    <span class="text-on-surface-variant">{days[0] === days[1] ? t('areas.arrivesOn', { day: on(days[1]) }) : t('areas.arrives', { from: on(days[0]), to: on(days[1]) })}</span>
                    {freeOver !== undefined && cost > 0 && (
                      <>
                        <span class="text-on-surface-variant">{t('areas.toFree', { amount: cash(freeOver - basket) })}</span>
                        <span aria-hidden="true" class="mt-1.5 block h-1 overflow-clip rounded-full bg-surface-container-high">
                          <span class="lux-meter block h-full rounded-full bg-brand" style={{ '--meter': Math.min(1, basket / freeOver) }} />
                        </span>
                      </>
                    )}
                  </span>
                  <span key={cost} class="shrink-0 animate-fade-in font-display text-title-l leading-tight whitespace-nowrap lining-nums tabular-nums">{cost === 0 ? t('checkout.free') : cash(cost)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div class="flex flex-col items-start gap-3 text-body-m">
              <p>{t('areas.noneHere')}</p>
              {none}
            </div>
          )}
          {options.length > 0 && (
            <div class="flex flex-col gap-2 border-t border-dashed border-outline-variant pt-3">
              <span class="text-label-m text-on-surface-variant">{t('areas.paysBy')}</span>
              {ways.length ? (
                <ul class="flex flex-wrap gap-2">
                  {ways.map((w) => (
                    <li key={w.method} class="inline-flex min-h-8 animate-pop-in items-center gap-1.5 rounded-full bg-surface-container px-3 text-label-l">
                      <SvgIcon body={icons[paymentMethod(w.method)!.icon]} class="size-4" />
                      {w.first ? t('areas.payFirst', { way: l(paymentMethod(w.method)!.label), amount: cash(w.first.cents / 100) }) : l(paymentMethod(w.method)!.label)}
                    </li>
                  ))}
                </ul>
              ) : (
                <p class="text-body-m text-error">{t('areas.noWay')}</p>
              )}
            </div>
          )}
        </div>
      </div>
    </Stage>
  );
}

/** A parcel with the way it travels on it, for a way to deliver. */
export const MethodArt = ({ icon }: { icon?: string }) => (
  <span aria-hidden="true" class="lux-banner relative isolate grid size-14 shrink-0 place-items-center overflow-clip rounded-2xl text-on-surface">
    <span class="lux-banner-glow pointer-events-none absolute -inset-1/4 -z-10" />
    <span class="lux-speed absolute inset-x-0 bottom-2.5 h-px" />
    <SvgIcon key={icon} body={icon} class="size-7 animate-pop-in" />
  </span>
);

/** What someone pays with: MoMo's badge where MTN's wallet is one of those taken, a telephone where it is not, a bank card, or notes. */
export function PayArt({ id, on, small }: { id: string; on: boolean; small?: boolean }) {
  const art: Record<string, ComponentChildren> = {
    momo: (
      <>
        <rect x="18" y="2" width="60" height="60" rx="8.500" class="body" />
        <path d="M18.300 54.300h59.400a8.500 8.500 0 0 1-8.200 7.700h-43a8.500 8.500 0 0 1-8.200-7.700Z" class="coin" />
        <path fill-rule="evenodd" d="M42.100 14.100 30.400 32.200c10.100 1.500 22.700 8.300 29.200 16.900 1.400-9.800-.7-21.200-6.700-28.200-3-3.300-6.900-5.500-10.800-6.800Zm2.300 7.500a5.400 5.400 0 1 1 0 10.800 5.400 5.400 0 0 1 0-10.800Z" class="coin" />
        <path d="M53.700 7.300 49.100 14.400c6.100 5.500 10.800 12.800 12.400 21.100 1-10.500-1.500-20.600-7.800-28.200Z" class="coin wave" />
      </>
    ),
    mobile_money: (
      <>
        <rect x="32" y="7" width="32" height="50" rx="6" class="body" />
        <rect x="35" y="12" width="26" height="36" rx="2.5" class="face" />
        <circle cx="48" cy="27" r="8" class="coin" />
        <path d="m44.5 27 2.6 2.6 4.6-5" class="tick" />
        <path d="M41 40.500h14" class="line" />
      </>
    ),
    card: (
      <>
        <rect x="14" y="13" width="68" height="42" rx="6" class="body" />
        <path d="M14 23h68v7H14z" class="face" />
        <rect x="21" y="37" width="12" height="9" rx="2" class="coin" />
        <path d="M58 46h17M58 40.500h10" class="line" />
      </>
    ),
    cash: (
      <>
        <rect x="20" y="12" width="60" height="32" rx="3.500" class="back" />
        <rect x="14" y="20" width="62" height="34" rx="3.500" class="body" />
        <rect x="18" y="24" width="54" height="26" rx="2" class="edge" />
        <circle cx="45" cy="37" r="8" class="coin" />
        <path d="M24 37h6M60 37h6" class="line" />
      </>
    ),
  };
  return (
    <svg viewBox="0 0 96 64" aria-hidden="true" data-on={on || undefined} class={`lux-pay shrink-0 ${small ? 'h-10 w-15' : 'h-14 w-21'}`}>
      {art[id] ?? art.card}
    </svg>
  );
}

/** What somebody new goes through to order, by who the shop sells to without an account. */
export function OrderPath({ rule, payments, i18n: { t } }: { rule: string; payments: ShopPayment[]; i18n: I18n }) {
  const taken = forGuests(payments, rule) ?? (rule === 'account' ? payments : []);
  const steps: { id: string; icon: keyof typeof icons }[] = [
    { id: 'bag', icon: 'shopping-bag-outline-rounded' },
    ...(rule === 'account' ? [{ id: 'account', icon: 'person-outline-rounded' } as const] : []),
    { id: 'address', icon: 'location-on-outline-rounded' },
    { id: 'pay', icon: 'payments-outline-rounded' },
    { id: 'done', icon: 'check-rounded' },
  ];
  return (
    <Stage label={t('guests.path')}>
      <ol key={rule} class="flex flex-col">
        {steps.map(({ id, icon }, i) => (
          <li key={id} class="relative flex animate-rise-in gap-3 pb-4 last:pb-0" style={{ animationDelay: `${i * 70}ms` }}>
            {i < steps.length - 1 && <span aria-hidden="true" class="absolute top-9 bottom-0 left-4.5 w-px bg-brand/50" />}
            <span class={`grid size-9 shrink-0 animate-pop-in place-items-center rounded-full ${id === 'account' || id === 'done' ? 'bg-inverse-surface text-inverse-on-surface' : 'bg-surface text-on-surface'}`} style={{ animationDelay: `${i * 70 + 60}ms` }}>
              <SvgIcon name={icon} class="size-4.5" />
            </span>
            <span class="flex min-w-0 flex-1 flex-col gap-2 pt-1.5 text-body-m">
              {t(id === 'done' && rule === 'account' ? 'guests.path.doneAccount' : `guests.path.${id}`)}
              {id === 'pay' && (
                <span class="-ml-1 flex flex-wrap gap-x-1 gap-y-2">
                  {payments.map((p) => (
                    <PayArt key={p.id} id={p.id} on={taken.includes(p)} small />
                  ))}
                </span>
              )}
            </span>
          </li>
        ))}
      </ol>
    </Stage>
  );
}

/** Up to three flags, one over the other; a globe for everywhere else. */
export const Flags = ({ area }: { area: Pick<DeliveryArea, 'countries'> }) => (
  <span aria-hidden="true" class="flex shrink-0 -space-x-2.5">
    {(area.countries === '*' ? [undefined] : area.countries.slice(0, 3)).map((c) => (
      <Flag key={c ?? '*'} code={c} size="size-9" />
    ))}
  </span>
);
