import { icons, ICON_VIEWBOX, type IconName } from '@/lib/icons';

export function SvgIcon({ name, class: className = 'size-6' }: { name: IconName; class?: string }) {
  return (
    <svg
      class={className}
      viewBox={ICON_VIEWBOX}
      aria-hidden="true"
      fill="currentColor"
      dangerouslySetInnerHTML={{ __html: icons[name] }}
    />
  );
}
