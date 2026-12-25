// What was changed about a shop's team and terms, and by whom, newest first:
// on the Team page for its owner, and on the shop's page for the platform.
import { useState } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { platformRole, roleLabel, suspendedFor, type TeamChange } from '@/lib/staff';
import { versionName } from '@/lib/versions';
import { Monogram } from './console-ui';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { Button } from './ui';

const SHOWN = 4;
/** `named`: says which of the platform's people did it, which is only their own business. */
export function Changes({ log, title, none, named = false, class: className, i18n }: { log: TeamChange[]; title: string; none: string; named?: boolean; class: string; i18n: I18n }) {
  const { t, l, ago } = i18n;
  const [all, setAll] = useState(false);
  const said = ({ what, by, platform, about = '', role, was, days, plan, planWas, why, to }: TeamChange) =>
    t(what === 'change' && role === was ? 'team.log.extra' : what === 'support' ? 'team.log.support' : `team.log.${what}`, {
      by: platform && !named ? l(platformRole.label) : (by ?? ''),
      about,
      role: l(roleLabel(role)),
      was: l(roleLabel(was)),
      ...(plan ? { plan: t(`shops.plan.${plan}`), planWas: t(`shops.plan.${planWas}`) } : {}),
      ...(why ? { why: l(suspendedFor(why)?.label ?? '') } : {}),
      ...(days ? { count: days } : {}),
      ...(to ? { version: versionName(to, i18n) } : {}),
    });
  return (
    <section class={className}>
      <h2 class={LABEL}>{title}</h2>
      {log.length ? (
        <ol class="flex flex-col gap-3.5">
          {log.slice(0, all ? log.length : SHOWN).map((e, i) => (
            <li key={e.id} class="lux-thread" style={{ '--d': i }}>
              {e.platform ? (
                <span class="relative grid size-9 animate-pop-in place-items-center rounded-full border border-brand/60 bg-surface text-brand">
                  <SvgIcon name="storefront-outline-rounded" class="size-5" />
                </span>
              ) : (
                <Monogram name={e.by ?? e.about ?? ''} class={`relative size-9 animate-pop-in text-title-m ${i ? '' : 'ring-2 ring-brand ring-offset-2 ring-offset-surface'}`} />
              )}
              <span class="flex min-w-0 flex-col text-body-m">
                <span>{said(e)}</span>
                <span class="text-label-m text-on-surface-variant">{ago(e.at)}</span>
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p class="text-body-m text-on-surface-variant">{none}</p>
      )}
      {log.length > SHOWN && !all && (
        <Button type="button" variant="tonal" class="self-start rounded-full" onClick={() => setAll(true)}>
          {t('admin.more')}
        </Button>
      )}
    </section>
  );
}
