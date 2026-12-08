// Social sign-in buttons, from src/data/auth-providers.json. Logos are built to
// SVG markup here, at build time, so no icon set ships to the browser.
//
// id: our name for the provider. cognito: the identity provider's name in the
// Cognito user pool (Google and Facebook are built in; anything else is a
// custom OIDC provider). Which ones a live build offers comes from
// PUBLIC_AUTH_PROVIDERS, so a button only appears once the pool has it.
import simpleIcons from '@iconify-json/simple-icons/icons.json';
import providers from '@/data/auth-providers.json';

export interface SocialProvider {
  id: string;
  label: string;
  cognito: string;
  /** Finished <svg> markup for the logo. */
  svg: string;
}

// Google's own four-colour G, as its sign-in branding asks.
const GOOGLE_G = `<svg viewBox="0 0 48 48" aria-hidden="true" class="size-5 shrink-0"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

const GRADIENTS: Record<string, string> = {
  'instagram-gradient': `<defs><radialGradient id="ig-grad" cx="0.3" cy="1.07" r="1.2"><stop offset="0" stop-color="#FFDD55"/><stop offset="0.1" stop-color="#FFDD55"/><stop offset="0.5" stop-color="#FF543E"/><stop offset="1" stop-color="#C837AB"/></radialGradient></defs>`,
};

type IconSet = { icons: Record<string, { body: string; width?: number; height?: number }>; width?: number; height?: number };

function markSvg(mark: string, fill?: string): string {
  if (mark === 'google') return GOOGLE_G;
  const [set, name] = mark.split(':');
  if (set !== 'simple-icons' || !name) throw new Error(`Unknown sign-in mark "${mark}"`);
  const icons = simpleIcons as IconSet;
  const icon = icons.icons[name];
  if (!icon) throw new Error(`simple-icons has no "${name}"`);
  const gradient = fill ? GRADIENTS[fill] : undefined;
  const paint = gradient ? 'url(#ig-grad)' : (fill ?? 'currentColor');
  const body = icon.body.replace(/fill="currentColor"/g, '').replace(/<path /g, `<path fill="${paint}" `);
  return `<svg viewBox="0 0 ${icon.width ?? icons.width ?? 24} ${icon.height ?? icons.height ?? 24}" aria-hidden="true" class="size-5 shrink-0">${gradient ?? ''}${body}</svg>`;
}

export function socialProviders(): SocialProvider[] {
  return providers.map((p) => ({ id: p.id, label: p.label, cognito: p.cognito, svg: markSvg(p.mark, p.fill) }));
}
