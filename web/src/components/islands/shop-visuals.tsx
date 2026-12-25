// A shop as a building (global.css, "The house"): a floor for each plan, a
// window for each feature, lit when the shop has it, and a door that opens
// once customers can come in. It follows the plan being looked at.
import type { I18n } from '@/lib/i18n';
import { FEATURE_ICONS, featuresOf, PLANS, planIncludes } from '@/lib/plan';
import { emblemOf, isOpen, type ShopFacts } from '@/lib/shops';
import { shadesOf } from '@/lib/theme.mjs';
import { Flag } from './country-picker';
import type { StatusIcons } from './orders-ui';
import { useSeen } from './stage';
import { SvgIcon } from './SvgIcon';
import { Door } from './team-visuals';

export function House({ facts: s, plan, icons, i18n: { t, country } }: { facts: ShopFacts; plan: string; icons: StatusIcons; i18n: I18n }) {
  const shade = shadesOf(s.themeSeed);
  const [ref, seen] = useSeen();
  const open = isOpen(s);
  const dark = !!s.suspended;
  // The ground floor is what every shop has.
  const floors = PLANS.filter((p) => featuresOf(p).length).reverse();
  const state = t(dark ? 'shops.door.suspended' : open ? 'shops.door.open' : 'shops.door.closed');
  return (
    <section
      ref={ref}
      data-dark={dark || undefined}
      class="lux-house lux-front relative isolate flex flex-col overflow-clip rounded-[1.75rem] text-white scheme-dark"
      style={{ '--wall': shade(20, 27), '--wall-deep': shade(16, 20), '--trim': shade(24, 72), backgroundImage: `radial-gradient(80% 55% at 50% 100%, ${shade(30, 34)}, transparent 75%), linear-gradient(180deg, ${shade(12, 9)}, ${shade(20, 17)})` }}
    >
      <span aria-hidden="true" class="lux-sheen" />
      <header class="flex items-center gap-3 px-5 pt-5">
        <img src={emblemOf(s)} alt="" width={56} height={56} decoding="async" class="size-14 shrink-0" />
        <div class="flex min-w-0 flex-col gap-1">
          <h1 class="font-display text-headline-s leading-tight wrap-anywhere">{s.name}</h1>
          <p class="flex items-center gap-2 text-body-m text-white/80">
            <span class="grid size-5 shrink-0 overflow-hidden rounded-full ring-1 ring-white/40">
              <Flag code={s.country} size="size-5" />
            </span>
            <span class="min-w-0">
              {country(s.country)}, {s.currency}
            </span>
          </p>
        </div>
      </header>
      <div class="mx-auto mt-5 flex w-52 flex-col">
        {floors.map((p, i) => {
          const has = PLANS.indexOf(plan) >= PLANS.indexOf(p);
          return (
            <div key={p} class="lux-floor" data-has={(has && seen) || undefined} style={{ '--d': floors.length - 1 - i }}>
              <span class="lux-floor-wall">
                {featuresOf(p).map((f) => {
                  const lit = planIncludes(plan, f, s.extras);
                  return (
                    <span key={f} tabIndex={0} data-lit={(lit && seen) || undefined} data-tooltip={`${t(`plan.${f}`)}: ${t(lit ? 'shops.has' : 'shops.hasNot')}`} class="lux-casement">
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
