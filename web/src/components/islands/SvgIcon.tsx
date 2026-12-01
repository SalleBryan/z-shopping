import { icons, ICON_VIEWBOX, type IconName } from '@/lib/icons';

/** A built-in icon by name, or `body`: paths a page passed in for a data-driven icon. */
export function SvgIcon({ name, body, class: className = '' }: { name?: IconName; body?: string; class?: string }) {
  // 24px unless the caller sets a size class.
  return (
    <svg
      class={/(^|s)size-/.test(className) ? className : `size-6 shrink-0 ${className}`}
      viewBox={ICON_VIEWBOX}
      aria-hidden="true"
      fill="currentColor"
      dangerouslySetInnerHTML={{ __html: body ?? (name ? icons[name] : '') }}
    />
  );
}
