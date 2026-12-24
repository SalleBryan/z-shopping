// A panel over the page: a side sheet on wide screens and a bottom sheet on
// phones, built on <dialog> so focus, Escape and the backdrop behave natively;
// it slides out before it closes.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import type { I18n } from '@/lib/i18n';
import { haptic } from './fields';
import { SvgIcon } from './SvgIcon';

const CLOSE_MS = 280;
/** Slides the sheet out, then does what is asked. */
export type CloseSheet = (after?: () => void) => void;

export function Sheet({ titleId, head, foot, i18n: { t }, onClose, children }: {
  /** The id of the element that names it. */
  titleId: string;
  head: ComponentChildren;
  foot?: (close: CloseSheet) => ComponentChildren;
  i18n: Pick<I18n, 't'>;
  onClose: () => void;
  children: ComponentChildren | ((close: CloseSheet) => ComponentChildren);
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const close: CloseSheet = (after) => {
    const dialog = ref.current;
    if (!dialog || closing.current) return;
    closing.current = true;
    dialog.setAttribute('data-closing', '');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.setTimeout(
      () => {
        dialog.close();
        after?.();
        onClose();
      },
      reduced ? 0 : CLOSE_MS,
    );
  };
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    dialog.showModal();
    haptic(6);
    const cancel = (e: Event) => (e.preventDefault(), close());
    dialog.addEventListener('cancel', cancel);
    return () => dialog.removeEventListener('cancel', cancel);
  }, []);
  return (
    // A click on the dialog itself (not its panel) is a click on the backdrop.
    <dialog ref={ref} class="lux-sheet" aria-labelledby={titleId} onClick={(e) => e.target === e.currentTarget && close()}>
      <div class="lux-sheet-panel flex flex-col overflow-hidden bg-surface-container-low text-on-surface">
        <span aria-hidden="true" class="mx-auto mt-2.5 h-1 w-9 shrink-0 rounded-full bg-on-surface-variant/40 md:hidden" />
        <div class="flex shrink-0 items-center justify-between gap-3 px-5 pt-3 pb-2 md:px-6 md:pt-5">
          {head}
          <button
            type="button"
            data-ripple
            class="state-layer press-morph grid size-10 shrink-0 place-items-center rounded-full border border-outline-variant text-on-surface-variant hover:text-on-surface"
            aria-label={t('common.close')}
            data-tooltip={t('common.close')}
            onClick={() => close()}
          >
            <SvgIcon name="close-rounded" class="size-5" />
          </button>
        </div>
        {typeof children === 'function' ? children(close) : children}
        {foot && <div class="shrink-0 border-t border-outline-variant/70 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:px-6">{foot(close)}</div>}
      </div>
    </dialog>
  );
}
