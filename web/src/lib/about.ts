// What the shop says about itself on its About page (src/pages/[locale]/about.astro):
// how to reach it, where to come, and what a change of it is in a few words.
import { dayName, spanName } from '@/lib/hours';
import type { I18n, Localized } from '@/lib/i18n';
import type { IconName } from '@/lib/icons';
import { same } from '@/lib/same';
import type { Business, ShopHours, ShopPlace, Span } from '@/lib/shop';

type Seller = Partial<Business> | null | undefined;
export interface Contact {
  id: 'call' | 'whatsapp' | 'mail';
  icon: IconName;
  href: string;
  /** The number or the address itself. */
  text: string;
}
/** The ways to reach the shop it gave, a call first. */
export function contactsOf(seller: Seller): Contact[] {
  const { phone, whatsapp, email } = seller ?? {};
  return [
    ...(phone ? [{ id: 'call', icon: 'call-outline-rounded', href: `tel:${phone.replace(/[^+\d]/g, '')}`, text: phone } as const] : []),
    ...(whatsapp ? [{ id: 'whatsapp', icon: 'whatsapp', href: `https://wa.me/${whatsapp.replace(/\D/g, '')}`, text: whatsapp } as const] : []),
    ...(email ? [{ id: 'mail', icon: 'mail-outline-rounded', href: `mailto:${email}`, text: email } as const] : []),
  ];
}

/** Where customers go: the address given for that, or the registered one. None for a shop that is only online. */
export const addressToCome = (place: ShopPlace | null | undefined, seller: Seller): string[] => (place?.visits === 'online' ? [] : (place?.address ?? seller?.address ?? []).filter((x) => x.trim()));

/** The way there in a map app: to the exact spot when it is known, otherwise to the address. Only for a shop that takes visitors. */
export function mapLink(place: ShopPlace | null | undefined, seller: Seller, name: string): string | undefined {
  if (place?.visits !== 'welcome') return undefined;
  const lines = addressToCome(place, seller);
  const to = place.point ?? (lines.length ? [name, ...lines].join(', ') : '');
  return to ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(to)}` : undefined;
}

type Say = Pick<I18n, 't' | 'l' | 'intl'>;
/** What changed in who sells, where to come or when, a line each; nothing for another setting, or when it is added or taken away as a whole. */
export function aboutChanges(field: string, before: unknown, after: unknown, { t, l, intl }: Say): string[] | undefined {
  if (field === 'shop.hours') {
    if (!after) return [t('settings.nothing')];
    const [was, now] = [before as ShopHours | null, after as ShopHours];
    const times = (day: Span[]) => (day.length ? day.map((span) => spanName(span, intl)).join(', ') : t('hours.closed'));
    const lines = now.days.flatMap((day, i) => (same(was?.days[i] ?? [], day) ? [] : [t('settings.change.day', { day: dayName(i, intl).replace(/^./, (x) => x.toLocaleUpperCase(intl)), times: times(day) })]));
    return [...lines, ...(was && was.zone !== now.zone ? [t('settings.change.zone')] : [])];
  }
  if (field !== 'shop.place' && field !== 'shop.business') return undefined;
  if (!after) return [t('settings.nothing')];
  if (field === 'shop.business' && !before) return undefined;
  const [was, now] = [(before ?? {}) as Record<string, unknown>, after as Record<string, unknown>];
  const say = (key: string): string => {
    const value = now[key];
    if (value === undefined) return t(`settings.change.${key}.gone`);
    if (key === 'visits') return t(`settings.place.${value as string}`);
    if (key === 'ids') return t('settings.change.ids');
    return t(`settings.change.${key}`, { now: Array.isArray(value) ? value.join(', ') : l(value as Localized) });
  };
  return ['visits', 'name', 'address', 'landmark', 'point', 'phone', 'whatsapp', 'email', 'ids'].filter((key) => !same(was[key], now[key])).map(say);
}
