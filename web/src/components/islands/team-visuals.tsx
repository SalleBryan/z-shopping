// The Team page's pictures: what someone may do as a row of doors, lit when
// they are open to them, and the invitation as it will be read. The looks are
// in global.css ("Doors and letters").
import type { I18n } from '@/lib/i18n';
import { shop } from '@/lib/shop';
import { cans, invitation, permissions } from '@/lib/staff';
import { Emblem, LABEL, Stage } from './stage';
import type { StatusIcons } from './orders-ui';
import { SvgIcon } from './SvgIcon';

/** One arched door: light comes through when it is open. */
export const Door = ({ open, icon, class: className = '' }: { open: boolean; icon?: string; class?: string }) => (
  <span aria-hidden="true" data-open={open || undefined} class={`lux-door ${className}`}>
    <span class="lux-door-light">{icon && <SvgIcon body={icon} class="size-1/2" />}</span>
    <span class="lux-door-leaf" />
  </span>
);

/** The doors in small, for a card: what they stand for is told in words. */
export function DoorsInShort({ role, extra, i18n: { t, l } }: { role: string; extra?: string[]; i18n: I18n }) {
  const can = cans(role, extra);
  const open = permissions.filter((p) => can.includes(p.id));
  return (
    <span class="flex shrink-0 gap-1 self-center" data-tooltip={open.map((p) => l(p.label)).join(', ')}>
      <span class="sr-only">{`${t('team.can')}: ${open.map((p) => l(p.label)).join(', ')}`}</span>
      {permissions.map((p) => (
        <Door key={p.id} open={can.includes(p.id)} class="h-7 w-[1.15rem]" />
      ))}
    </span>
  );
}

/** What a role opens, following what is picked. */
export function Doors({ role, extra, icons, i18n: { t, l } }: { role: string; extra: string[]; icons: StatusIcons; i18n: I18n }) {
  const can = cans(role, extra);
  return (
    <section class="lux-stats relative isolate flex flex-col gap-4 overflow-clip rounded-[1.25rem] p-4 text-on-surface scheme-dark">
      <h3 class={`${LABEL} text-brand`}>{t('team.can')}</h3>
      <div class="mx-auto flex w-full max-w-72 justify-between gap-1.5">
        {permissions.map((p) => (
          <Door key={p.id} open={can.includes(p.id)} icon={icons[p.icon]} class="h-16 flex-1" />
        ))}
      </div>
      <ul class="flex flex-col gap-1.5 text-body-m" aria-live="polite">
        {permissions.map((p) => {
          const open = can.includes(p.id);
          return (
            <li key={p.id} class={`flex items-start gap-2.5 transition-opacity duration-(--duration-spatial) ${open ? '' : 'text-on-surface-variant opacity-70'}`}>
              <SvgIcon key={String(open)} name={open ? 'check-rounded' : 'lock-outline-rounded'} class={`mt-0.5 size-4 shrink-0 animate-pop-in ${open ? 'text-brand' : ''}`} />
              <span>
                {!open && <span class="sr-only">{t('team.cannot')} </span>}
                {l(p.label)}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The invitation, half out of its envelope, with the name as it is typed. */
export function Letter({ name, i18n: { t, l } }: { name: string; i18n: I18n }) {
  const fill = (text: string) => text.replaceAll('{shop}', shop.name);
  const [before = '', after = ''] = fill(l(invitation.text).split('<br>')[0]!).split('{name}');
  return (
    <Stage label={t('team.letter')}>
      <div class="lux-envelope mx-auto w-full max-w-xs">
        <div class="lux-letter mx-4 flex flex-col gap-2 rounded-t-lg bg-surface-container-lowest p-4 pb-20 text-on-surface scheme-light">
          <p class="font-display text-title-l leading-tight text-balance">{fill(l(invitation.subject))}</p>
          <p class="text-body-m wrap-anywhere text-on-surface-variant">
            {before}
            {name.trim() ? <b class="font-medium text-on-surface">{name.trim()}</b> : <span class="inline-block w-16 border-b border-dashed border-outline" />}
            {after}
          </p>
        </div>
        <div aria-hidden="true" class="lux-envelope-front">
          <span class="lux-envelope-seal">
            <Emblem id="wax" class="size-10" />
          </span>
        </div>
      </div>
    </Stage>
  );
}
