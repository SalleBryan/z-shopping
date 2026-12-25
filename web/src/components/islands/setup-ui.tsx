// Setting up a shop that was made from the console: how far it is, and the
// command that does it by hand (infra/scripts/set_up_shop.py).
import type { I18n } from '@/lib/i18n';
import type { ShopFacts } from '@/lib/shops';
import { LABEL } from './stage';
import { SvgIcon } from './SvgIcon';
import { ToolButton } from './ui';

/** A command to run in a terminal, with a button that copies it. */
export const Command = ({ text, i18n: { t } }: { text: string; i18n: I18n }) => (
  <p class="flex w-fit max-w-full items-center gap-2 rounded-full border border-outline-variant bg-surface py-1 pr-1 pl-4 text-on-surface">
    <code class="min-w-0 truncate text-body-m">{text}</code>
    <ToolButton icon="content-copy-outline-rounded" label={t('shops.copy')} doneLabel={t('shops.copied')} onClick={() => navigator.clipboard.writeText(text)} />
  </p>
);

const STEPS = ['asked', 'working', 'done'] as const;
/** What is done, what is at work and what follows. */
export function SetupSteps({ state, class: className = '', i18n: { t } }: { state: NonNullable<ShopFacts['setup']>['state']; class?: string; i18n: I18n }) {
  // Whoever asked is done with their part; what was asked for has begun, or waits for someone.
  const now = state === 'done' ? 2 : state === 'byHand' || state === 'stuck' ? -1 : 1;
  return (
    <section class={className} aria-labelledby="setup-title">
      <h2 id="setup-title" class={LABEL}>
        {t('shops.setup')}
      </h2>
      <ol class="flex flex-col gap-6" aria-live="polite">
        {STEPS.map((s, i) => {
          const at = !i || i < now ? 'done' : i === now ? 'now' : 'later';
          return (
            <li key={s} class="lux-thread [--below:-1.1rem]" style={{ '--d': i }} aria-current={at === 'now' ? 'step' : undefined}>
              <span key={at} class={`relative grid size-9 animate-pop-in place-items-center rounded-full border ${at === 'done' ? 'border-inverse-surface bg-inverse-surface text-inverse-on-surface' : at === 'now' ? 'border-brand bg-surface text-brand' : 'border-outline-variant bg-surface text-on-surface-variant'}`}>
                {at === 'done' ? <SvgIcon name="check-rounded" class="size-5" /> : at === 'now' ? <SvgIcon name="sync-rounded" class="size-5 animate-[spin_3s_linear_infinite] motion-reduce:animate-none" /> : <span class="text-label-l tabular-nums">{i + 1}</span>}
              </span>
              <span class={`flex min-w-0 flex-col text-body-m ${at === 'later' ? 'text-on-surface-variant' : ''}`}>
                <span class="font-medium">{t(`shops.setup.${s}`)}</span>
                <span class="text-on-surface-variant">{t(`shops.setup.${s}.text`)}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
