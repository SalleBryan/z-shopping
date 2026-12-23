// Dev server only: open any page as an invented shopper by adding ?as= to its
// address, for example /en/account/?as=shopper or /fr/checkout/?as=guest.
// The page then reloads without the parameter, so it looks exactly like the
// real platform. Personas are listed in src/dev/personas.ts.
import { PERSONAS, applyPersona, type ShopperPast } from '@/dev/personas';

const url = new URL(location.href);
const as = url.searchParams.get('as');
if (as && as in PERSONAS) {
  const past = as === 'shopper' || as === 'owner' ? await fetch('/__dev/persona.json').then((r) => r.json() as Promise<ShopperPast>) : undefined;
  applyPersona(as, past);
  url.searchParams.delete('as');
  location.replace(url);
}
