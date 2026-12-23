// Setting up the second step of a sign-in: the key goes into an authenticator
// app, by scanning it, by opening the app on this same phone, or by hand.
import { encode } from 'uqr';
import type { I18n } from '@/lib/i18n';
import { SvgIcon } from './SvgIcon';
import { ToolButton } from './ui';

/** Drawn here, so the key never leaves the page. Dark on light in both themes, which cameras need. */
function Qr({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { border: 3 });
  const path = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} class="size-36 shrink-0 rounded-xl bg-white text-black" shape-rendering="crispEdges">
      <path d={path} fill="currentColor" />
    </svg>
  );
}

export function TwoStep({ secret, uri, i18n: { t } }: { secret: string; uri: string; i18n: I18n }) {
  return (
    <div class="flex flex-col gap-4 rounded-[1.5rem] bg-surface-container-low p-4 sm:flex-row sm:items-center">
      <span class="self-center max-sm:[@media(pointer:coarse)]:hidden">
        <Qr text={uri} label={t('twoStep.qr')} />
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <p class="text-body-m">{t('twoStep.how')}</p>
        <a href={uri} data-ripple class="state-layer press-morph inline-flex h-11 items-center justify-center gap-2 rounded-full border border-outline-variant px-4 text-label-l font-medium sm:self-start">
          <SvgIcon name="open-in-new-rounded" class="size-5" />
          {t('twoStep.open')}
        </a>
        <div class="flex items-center gap-2">
          <p class="flex min-w-0 flex-1 flex-col">
            <span class="text-label-m text-on-surface-variant">{t('twoStep.key')}</span>
            <code class="text-body-m break-all">{secret.replace(/(.{4})(?=.)/g, '$1 ')}</code>
          </p>
          <ToolButton icon="content-copy-outline-rounded" label={t('twoStep.copy')} doneLabel={t('admin.copied')} onClick={() => navigator.clipboard?.writeText(secret)} />
        </div>
      </div>
    </div>
  );
}
