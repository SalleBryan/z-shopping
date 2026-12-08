// Dev server only: open any page as an invented shopper by adding ?as= to its
// address, for example /en/account/?as=shopper or /fr/checkout/?as=guest.
// The page then reloads without the parameter, so it looks exactly like the
// real platform. Personas are listed in src/dev/personas.ts.
import { PERSONAS, applyPersona } from '@/dev/personas';

const url = new URL(location.href);
const as = url.searchParams.get('as');
if (as && as in PERSONAS) {
  const cart = as === 'shopper' ? await fetch('/__dev/cart.json').then((r) => r.json() as Promise<unknown[]>) : [];
  applyPersona(as, cart);
  url.searchParams.delete('as');
  location.replace(url);
}
