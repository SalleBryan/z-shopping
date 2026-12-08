// Share a page: the device's share sheet where there is one, otherwise the
// link is copied and the button says so for a moment.
import { useState } from 'preact/hooks';
import { createI18n } from '@/lib/i18n';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';

export default function ShareButton({ locale, title }: { locale: string; title: string }) {
  const { t } = createI18n(locale);
  const [copied, setCopied] = useState(false);
  const label = copied ? t('product.linkCopied') : t('product.share');
  return (
    <button
      type="button"
      data-ripple
      aria-label={label}
      data-tooltip={label}
      class="state-layer press-morph grid size-12 shrink-0 place-items-center rounded-full border border-outline-variant text-on-surface-variant transition-colors hover:text-on-surface"
      onClick={async () => {
        const url = location.href;
        if (navigator.share) {
          try {
            await navigator.share({ title, url });
          } catch {
            /* The shopper closed the share sheet. */
          }
          return;
        }
        await navigator.clipboard?.writeText(url);
        setCopied(true);
        haptic(8);
        window.setTimeout(() => setCopied(false), 1800);
      }}
    >
      <SvgIcon key={String(copied)} name={copied ? 'check-rounded' : 'ios-share-rounded'} class="size-5 animate-pop-in" />
    </button>
  );
}
