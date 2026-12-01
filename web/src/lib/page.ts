import { LOCALES, createI18n } from '@/lib/i18n';

/** The language of the page being rendered, from its /[locale]/ segment. */
export const useI18n = (astro: { params: Record<string, string | undefined> }) => createI18n(String(astro.params.locale ?? ''));

/** getStaticPaths entries for one page per language. */
export const localeParams = () => LOCALES.map((l) => ({ params: { locale: l.id } }));
