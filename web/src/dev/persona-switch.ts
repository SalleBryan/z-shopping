// Dev server only: open any page as an invented shopper by adding ?as= to its
// address, for example /en/account/?as=shopper or /fr/checkout/?as=guest.
// The page then reloads without the parameter, so it looks exactly like the
// real platform. Personas are listed in src/dev/personas.ts.
import { PERSONAS, applyPersona, hasPast, type ShopperPast } from '@/dev/personas';

const url = new URL(location.href);
const net = url.searchParams.get('net');
if (net) {
  // ?net=off shows the pages without a connection, ?net=on as they were (src/stores/connection.ts).
  sessionStorage.setItem('dev:net', net);
  url.searchParams.delete('net');
  history.replaceState(null, '', url);
  dispatchEvent(new Event(net === 'off' ? 'offline' : 'online'));
}
const as = url.searchParams.get('as');
if (as && as in PERSONAS) {
  const past = hasPast(as) ? await fetch('/__dev/persona.json').then((r) => r.json() as Promise<ShopperPast>) : undefined;
  await applyPersona(as, past);
  url.searchParams.delete('as');
  location.replace(url);
}
