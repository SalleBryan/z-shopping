// A shop as a building (global.css, "The house"): a floor for each plan, a
// window for each feature, lit when the shop has it, and a door that opens
// once customers can come in. It follows the plan being looked at, and stands
// in scaffolding while the shop is being set up.
import type { I18n } from '@/lib/i18n';
import { FEATURE_ICONS, featuresOf, PLANS, planIncludes } from '@/lib/plan';
import { emblemOf, isOpen, setupWaits, type ShopFacts } from '@/lib/shops';
import { shadesOf } from '@/lib/theme.mjs';
import { Flag } from './country-picker';
import type { StatusIcons } from './orders-ui';
import { useSeen } from './stage';
import { SvgIcon } from './SvgIcon';
import { Door } from './team-visuals';

/** What a shop looks like from the street, as far as it is known. */
export type Looks = Pick<ShopFacts, 'name' | 'themeSeed' | 'country' | 'currency' | 'letters' | 'emblem'>;

/** The front of a shop: its colour, its emblem, and a door that opens once customers can come in. */
export function Front({ facts: s, state, open = false, i18n }: { facts: Looks; /** What the door says. */ state: string; open?: boolean; i18n: I18n }) {
  const shade = shadesOf(s.themeSeed);
  return (
    <div class="lux-front relative isolate flex items-end gap-3.5 overflow-clip px-4 pt-5 text-white scheme-dark sm:px-5" style={{ backgroundImage: `radial-gradient(90% 120% at 85% 100%, ${shade(34, 36)}, transparent 70%), linear-gradient(115deg, ${shade(16, 13)}, ${shade(26, 23)})` }}>
      <span aria-hidden="true" class="lux-sheen" />
      <img src={emblemOf(s)} alt="" width={64} height={64} decoding="async" class="mb-4 size-16 shrink-0 self-center" />
      <div class="mb-4 flex min-w-0 flex-1 flex-col gap-1.5 self-center">
        <h2 class="font-display text-headline-s leading-tight wrap-anywhere">{s.name}</h2>
        <Place facts={s} i18n={i18n} />
      </div>
      <span class="relative shrink-0 self-end" data-tooltip={state}>
        <span class="sr-only">{state}</span>
        <Door open={open} class="h-19 w-12 rounded-b-none" />
      </span>
    </div>
  );
}

const Place = ({ facts: s, i18n: { country } }: { facts: Looks; i18n: I18n }) => (
  <p class="flex items-center gap-2 text-body-m text-white/80">
    {s.country && (
      <>
        <span class="grid size-5 shrink-0 overflow-hidden rounded-full ring-1 ring-white/40">
          <Flag code={s.country} size="size-5" />
        </span>
        <span class="min-w-0">
          {country(s.country)}
          {s.currency && `, ${s.currency}`}
        </span>
      </>
    )}
  </p>
);

/** `draft`: one that is still being made up, on a page with a title of its own. */
export function House({ facts: s, plan, draft = false, icons, i18n }: { facts: ShopFacts; plan: string; draft?: boolean; icons: StatusIcons; i18n: I18n }) {
  const { t } = i18n;
  const shade = shadesOf(s.themeSeed);
  const [ref, seen] = useSeen();
  const open = isOpen(s);
  const dark = !!s.suspended;
  // The ground floor is what every shop has.
  const floors = PLANS.filter((p) => featuresOf(p).length).reverse();
  const building = !dark && !!s.setup;
  const Name = draft ? 'p' : 'h1';
  const state = t(draft ? 'newShop.house' : dark ? 'shops.door.suspended' : building ? (setupWaits(s) ? 'shops.door.waits' : 'shops.door.setup') : open ? 'shops.door.open' : 'shops.door.closed');
  return (
    <section
      ref={ref}
      data-dark={dark || undefined}
      data-building={(building && (setupWaits(s) ? 'waits' : 'now')) || undefined}
      class="lux-house lux-front relative isolate flex flex-col overflow-clip rounded-[1.75rem] text-white scheme-dark"
      style={{ '--wall': shade(20, 27), '--wall-deep': shade(16, 20), '--trim': shade(24, 72), backgroundImage: `radial-gradient(80% 55% at 50% 100%, ${shade(30, 34)}, transparent 75%), linear-gradient(180deg, ${shade(12, 9)}, ${shade(20, 17)})` }}
    >
      <span aria-hidden="true" class="lux-sheen" />
      <header class="flex items-center gap-3 px-5 pt-5">
        <img src={emblemOf(s)} alt="" width={56} height={56} decoding="async" class="size-14 shrink-0" />
        <div class="flex min-w-0 flex-col gap-1">
          <Name class="font-display text-headline-s leading-tight wrap-anywhere">{s.name}</Name>
          <Place facts={s} i18n={i18n} />
        </div>
      </header>
      <div class="relative mx-auto mt-5 flex w-52 flex-col">
        {building && <span aria-hidden="true" class="lux-scaffold" />}
        {floors.map((p, i) => {
          const has = !building && PLANS.indexOf(plan) >= PLANS.indexOf(p);
          return (
            <div key={p} class="lux-floor" data-has={(has && seen) || undefined} style={{ '--d': floors.length - 1 - i }}>
              <span class="lux-floor-wall">
                {featuresOf(p).map((f) => {
                  const lit = planIncludes(plan, f, s.extras);
                  return (
                    <span key={f} tabIndex={0} data-lit={(lit && seen && !building) || undefined} data-tooltip={`${t(`plan.${f}`)}: ${t(lit ? 'shops.has' : 'shops.hasNot')}`} class="lux-casement">
                      <SvgIcon body={icons[FEATURE_ICONS[f]]} class="size-5" />
                      <span class="sr-only">{`${t(`plan.${f}`)}: ${t(lit ? 'shops.has' : 'shops.hasNot')}`}</span>
                    </span>
                  );
                })}
              </span>
            </div>
          );
        })}
        <div class="lux-ground">
          <span aria-hidden="true" class="lux-awning" />
          <span aria-hidden="true" class="lux-vitrine" />
          <span class="relative">
            <Door open={open && seen} class="h-19 w-12 rounded-b-none" />
            {dark && <span aria-hidden="true" class="lux-doorsign">{t('shops.door.sign')}</span>}
          </span>
          <span aria-hidden="true" class="lux-vitrine" />
        </div>
      </div>
      <p key={state} class="lux-pavement relative animate-fade-in px-5 py-3 text-center text-label-l font-medium">{state}</p>
    </section>
  );
}
