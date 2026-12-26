// What the returning shopper has done in this shop, for the dev personas: the
// picks are in the shop's persona.json, and names, prices and photos come from
// its real catalogue. Served at /__dev/persona.json on the dev server only
// (astro.config.mjs injects it).
import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import type { Order } from '@/lib/account';
import type { Address } from '@/lib/address';
import { getBrandMap, getAllProducts } from '@/lib/catalog';
import type { AlertStore, LocalAlert } from '@/lib/local-alerts';
import type { KeptAlert } from '@/stores/alerts';
import type { PromoStore } from '@/lib/local-promos';
import { dayAfter, shares, takenOff, type PromoChange, type PromoTerms } from '@/lib/promos';
import { emptyPiece, palette, pieceOf, type Piece } from '@/lib/piece-draft';
import { after, type StockChange } from '@/lib/stockroom';
import { variantKey } from '@/lib/inventory';
import { guestId, type Counts, type LocalOrder } from '@/lib/local-backend';
import { MAIN, placeOf, type Place } from '@/lib/places';
import type { PieceStore } from '@/lib/local-catalogue';
import type { ProductChange, ShopProduct } from '@/lib/products';
import { shop } from '@/lib/shop';
import { deliveryOptions } from '@/lib/delivery-areas';
import { oursToPay, refundOf, shopReturns, type OrderReturn, type ReturnItem } from '@/lib/returns';
import { choosePayment, paymentMethod, waysToPay } from '@/lib/payments';
import type { SettingsStore } from '@/lib/local-settings';
import type { LocalPerson } from '@/lib/local-staff';
import type { CashDue } from '@/lib/summary';
import picks from '@shop/persona.json';
import opening from '@shop/availability.json';
import productsFile from '@shop/products.json?raw';
import { drawEmblem, type Emblem } from '@/lib/emblem.mjs';
import type { ShopFacts } from '@/lib/shops';
import type { TeamChange } from '@/lib/staff';
import { shops as neighbours } from './shops.json';
import invented from './versions.json';
import type { LocalRun } from '@/lib/local-staff';
import type { Release } from '@/lib/versions';

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const DAY = 24 * 60;

/** An order in persona.json; returns are listed as asked for, with a step a day until yesterday. */
interface Pick {
  code: string;
  daysAgo: number;
  steps: string[];
  /** `place`: where it is packed, when that is not the shop itself. */
  items: { id: string; size: string; color: string; quantity: number; place?: string }[];
  returns?: { steps: { status: string; note?: string }[]; outcome: OrderReturn['outcome']; items: ReturnItem[] }[];
  tracking?: Order['tracking'];
  handover?: Order['handover'];
  updates?: Order['updates'];
  /** The promo code it was placed with, from those of the shop. */
  promo?: string;
  cancelledBecause?: string;
  depositKept?: boolean;
}
interface PromoPick extends Omit<PromoTerms, 'starts' | 'ends'> {
  starts?: number;
  ends?: number;
  stopped?: boolean;
  used?: number;
  off?: number;
  sold?: number;
  changes: { daysAgo: number; by: string; what: PromoChange['what'] }[];
}
const promoPicks = ('promos' in picks ? picks.promos : []) as PromoPick[];
/** Someone who works in the shop; without `seenMinutesAgo` they have not come in yet. */
interface Colleague {
  name: string;
  email: string;
  role: string;
  extra?: string[];
  place?: string;
  daysAgo: number;
  seenMinutesAgo?: number;
}
/** Another shop, in shops.json. */
interface Neighbour extends Omit<ShopFacts, 'url' | 'online' | 'owner' | 'seen' | 'emblem' | 'suspended' | 'setup'> {
  setup?: { state: NonNullable<ShopFacts['setup']>['state']; minutesAgo: number };
  suspended?: { why: string; daysAgo: number };
  /** How many versions it is behind; its next update stops half way. */
  on?: number;
  stops?: boolean;
  log?: (Omit<TeamChange, 'id' | 'at'> & { daysAgo: number })[];
  owner?: { name: string; daysAgo: number; invited?: boolean };
  seenMinutesAgo?: number;
  emblem?: Emblem;
}
/** An order of one product that went well, for the days of the summary; those with `cash` were paid at the door to whoever is named. */
interface Sale {
  daysAgo: number;
  id: string;
  quantity?: number;
  steps?: string[];
  cash?: string;
  carrier?: boolean;
}
/** Someone else's orders, for the owner's pages. */
interface Customer {
  email: string;
  /** Has no account, and is known by the phone number. */
  guest?: boolean;
  locale?: string;
  address: Address;
  orders: Pick[];
}

export const GET: APIRoute = async () => {
  /** Where the shop keeps its stock; nothing: in the shop itself. */
  const places = ('places' in picks ? picks.places : []) as Place[];
  const [pieces, brands] = await Promise.all([getAllProducts(), getBrandMap()]);
  const piece = (id: string) => {
    const found = pieces.find((p) => p.id === id);
    if (!found) throw new Error(`persona.json: unknown product "${id}"`);
    return found.data;
  };

  const cart = await Promise.all(
    picks.cart.map(async ({ id, size }) => {
      const data = piece(id);
      return {
        id,
        name: data.name,
        // The name, as the product page puts it in the cart.
        brand: brands.get(data.brand)?.name ?? data.brand,
        color: data.colors[0]!.id,
        colorLabel: data.colors[0]!.label,
        size,
        quantity: 1,
        unitPrice: data.price,
        image: (await getImage({ src: data.images[0]!.src, width: 480, height: 480, fit: 'cover' })).src,
        path: `/products/${id}/`,
      };
    }),
  );

  const orderOf = ({ code, daysAgo, steps, items, returns, promo: used, ...rest }: Pick, address: Address, locale?: string): LocalOrder => {
    const lines = items.map(({ id, place: _, ...line }) => ({ productId: id, name: piece(id).name, ...line, unitPriceCents: piece(id).price * 100 }));
    const itemsCents = lines.reduce((n, l) => n + l.unitPriceCents * l.quantity, 0);
    const delivery = deliveryOptions(address, itemsCents / 100)[0]!;
    const promo = promoPicks.find((p) => p.code === used);
    const off = promo ? takenOff(promo, itemsCents, delivery.cost * 100) : 0;
    const shippingCents = promo?.gives === 'delivery' ? 0 : delivery.cost * 100;
    if (promo && promo.gives !== 'delivery') shares(lines.map((x) => x.unitPriceCents * x.quantity), off).forEach((part, i) => part && Object.assign(lines[i]!, { offCents: part }));
    const createdAt = ago(daysAgo * DAY);
    const cents = itemsCents + delivery.cost * 100 - off;
    // Paid online or on delivery, as the steps say; not picked yet while it waits.
    const online = steps.includes('PAID') || (steps.includes('CONFIRMED') ? false : undefined);
    const offer = waysToPay({ payer: address.country, receiver: address.country, area: delivery.area, cents, delivery: shippingCents }).find((w) => paymentMethod(w.method)?.online === online);
    const way = offer && choosePayment({ method: offer.method, ...(offer.first ? { first: { method: offer.first.ways[0]!.method, cents: offer.first.cents } } : {}) }, [offer]);
    /** What was paid online: all of it, or the part before it left. */
    const paid = way && (way.first ?? (online ? way : undefined));
    const order: LocalOrder = {
      orderId: `${createdAt.replace(/[-:]/g, '').slice(0, 15)}-${code}`,
      status: steps.at(-1)!,
      createdAt,
      items: lines,
      itemsCents,
      shippingCents,
      ...(promo ? { promo: { code: promo.code, gives: promo.gives, cents: off } } : {}),
      totalCents: cents,
      currency: shop.currency,
      shipping: { method: delivery.method.id, area: delivery.area, days: delivery.days, address },
      ...(way ? { payment: { ...way, ...(paid ? { attempts: [{ ...paid, id: `preview-${code}`, at: createdAt, url: '', state: 'paid' as const }] } : {}) } } : {}),
      history: steps.map((status, i) => ({ status, at: ago(Math.max(0, daysAgo - i * Math.min(0.6, daysAgo / steps.length)) * DAY) })),
      ...(locale ? { locale } : {}),
      ...(places.length && steps.at(-1) !== 'CANCELLED' ? { held: items.map(({ id, ...line }) => ({ productId: id, ...line })), places: [...new Set(items.map(placeOf))] } : {}),
      ...rest,
    };
    for (const { steps: moves, outcome, items: back } of returns ?? []) {
      const { cents: refund, amount, currency } = refundOf(order, back);
      (order.returns ??= []).push({
        id: String(order.returns.length + 1),
        status: moves.at(-1)!.status,
        outcome,
        items: back,
        sendBack: oursToPay(back) ? 'shop' : shopReturns.sendBack,
        ...(outcome === 'refund' ? { refund: { cents: refund, amount, currency } } : {}),
        history: moves.map((move, i) => ({ ...move, at: ago((moves.length - i) * DAY) })),
      });
    }
    return order;
  };
  const orders = (picks.orders as Pick[]).map((pick) => orderOf(pick, picks.address));
  const customers = Object.fromEntries((picks.customers as Customer[]).map((c) => [c.guest ? guestId(c.address.phone!) : c.email, c.orders.map((pick) => ({ ...orderOf(pick, c.address, c.locale), ...(c.guest ? { guest: { key: pick.code.repeat(3).slice(0, 28) } } : {}) })).reverse()]));

  // The shop's other sales, handed out to its customers in turn: those paid at the door to the ones where that is possible.
  const sales = ('sales' in picks ? picks.sales : []) as Sale[];
  const cash: Record<string, CashDue> = {};
  const buyers = (picks.customers as Customer[]).filter((c) => !c.guest);
  for (const [i, { daysAgo, id, quantity = 1, steps, cash: who, carrier = false }] of sales.entries()) {
    const able = buyers.filter((c) => (c.address.country === 'CM') === (who !== undefined || shop.country === 'CM'));
    const buyer = able[i % able.length]!;
    const { colors, sizes } = piece(id);
    const on = steps ?? ['PENDING_PAYMENT', who === undefined ? 'PAID' : 'CONFIRMED', 'PACKED', 'SHIPPED', 'DELIVERED'];
    const code = (0x5a1e00000000 + i * 0x1f3d5b7901).toString(16).slice(-12).padStart(12, '0');
    const order = orderOf({ code, daysAgo, steps: on, items: [{ id, quantity, color: colors[i % colors.length]!.id, size: sizes[Math.floor(sizes.length / 2)]! }], ...(who && carrier ? { tracking: { carrier: who } } : {}) }, buyer.address, buyer.locale);
    customers[buyer.email] = [...customers[buyer.email]!, order].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (who !== undefined && order.payment) cash[order.orderId] = { orderId: order.orderId, customer: buyer.email, amount: order.payment.amount, currency: order.payment.currency, since: order.history!.at(-1)!.at, carrier, ...(who ? { who } : {}) };
  }

  const team = (picks.team as Colleague[]).map(({ daysAgo, seenMinutesAgo: seen, ...p }): LocalPerson => ({ ...p, person: p.email, since: ago(daysAgo * DAY), ...(seen === undefined ? { status: 'invited' } : { status: 'active', seen: ago(seen), twoStep: p.role === 'owner' }) }));

  // Each version has what the ones before it changed.
  const versions: SettingsStore['versions'] = [];
  for (const { by, daysAgo, values } of picks.settings)
    versions.unshift({ version: versions.length + 1, at: ago(daysAgo * DAY), by, changed: Object.keys(values).sort() as (typeof versions)[number]['changed'], values: { ...versions[0]?.values, ...(values as object) } });

  // What was done to a product, oldest first; it ends at the price in the file.
  const products: Record<string, ShopProduct> = {};
  for (const { id, daysAgo, ...line } of picks.products as (Omit<ProductChange, 'at'> & { id: string; daysAgo: number })[]) {
    const p = (products[id] ??= { id, price: piece(id).price, changes: [] });
    if (line.now) Object.assign(p, { price: line.now, priced: true });
    if (line.what === 'hide') p.hidden = true;
    if (line.what === 'show') delete p.hidden;
    p.changes.unshift({ at: ago(daysAgo * DAY), ...line });
  }

  // What they cost the shop, since it opened its cash book.
  for (const [id, cost] of Object.entries(('costs' in picks ? picks.costs : {}) as Record<string, number>))
    Object.assign((products[id] ??= { id, price: piece(id).price, changes: [] }), { costs: [{ from: ago(40 * DAY), cents: cost * 100 }] });

  // Deliveries and counts, oldest first, over the opening stock; numbers are by how much each colour and size changed.
  const stock: Counts = {};
  const first = Object.fromEntries((opening as { id: string; variants: { color: string; size: string; quantity: number }[] }[]).map((p) => [p.id, Object.fromEntries(p.variants.map((v) => [variantKey(v.color, v.size), v.quantity]))]));
  type StockPick = { id: string; daysAgo: number; by: string; what: StockChange['what']; place?: string; from?: string; to?: string; pieces: Record<string, number> };
  for (const { id, daysAgo, by, what, place, from, to, pieces: moved } of picks.stock as unknown as StockPick[]) {
    const s = (stock[piece(id).id] ??= { base: { ...first[id] }, rev: 'preview', changes: [] });
    // Pieces that leave for another place are in neither, until someone says they arrived.
    const where = from ?? place ?? MAIN;
    const left = where === MAIN ? s.base : ((s.at ??= {})[where] ??= {});
    const lines = Object.entries(moved).map(([variant, n]) => ({ variant, ...(left[variant] === undefined ? {} : { was: left[variant] }), now: after(left[variant], from ? -n : n) }));
    for (const { variant, now } of lines) left[variant] = now;
    if (from && to) (s.moves ??= []).unshift({ id: `m${s.changes.length}`, from, to, at: ago(daysAgo * DAY), by, pieces: moved });
    s.changes.unshift({ at: ago(daysAgo * DAY), by, what, ...(place ? { place } : {}), ...(from ? { from, to } : {}), pieces: lines });
  }

  // What is not published yet: changes to a product, or a new one without a photo so far.
  const drafts: PieceStore['drafts'] = {};
  const files = JSON.parse(productsFile) as Parameters<typeof pieceOf>[0][];
  for (const { id, hoursAgo, by, colors, price, ...changes } of picks.drafts as (Partial<Omit<Piece, 'colors'>> & { id: string; hoursAgo: number; by: string; colors?: string[]; price?: number })[]) {
    const file = files.find((p) => 'id' in p && p.id === id);
    drafts[id] = { content: { ...(file ? pieceOf(file) : emptyPiece()), ...changes, ...(colors ? { colors: palette.filter((c) => colors.includes(c.id)) } : {}) }, ...(price ? { price } : {}), rev: 'preview', at: ago(hoursAgo * 60), by };
  }

  // The other shops of the platform; one without products has a site that does not answer.
  const shops = (neighbours as Neighbour[]).map(({ owner, seenMinutesAgo: seen, emblem, suspended, setup, log: _, on: __, stops: ___, ...s }): ShopFacts => ({
    ...s,
    url: setup ? '' : `https://${s.id}.example.test`,
    ...(setup ? { setup: { state: setup.state, at: ago(setup.minutesAgo) } } : {}),
    online: s.products !== undefined,
    ...(emblem ? { emblem: drawEmblem(emblem, s.themeSeed) } : {}),
    ...(owner ? { owner: { name: owner.name, email: `${s.id}@example.test`, status: owner.invited ? 'invited' : 'active', since: ago(owner.daysAgo * DAY) } } : {}),
    ...(seen === undefined ? {} : { seen: ago(seen) }),
    ...(suspended ? { suspended: { why: suspended.why, since: ago(suspended.daysAgo * DAY) } } : {}),
  }));
  const logs = Object.fromEntries((neighbours as Neighbour[]).map(({ id, log = [] }) => [id, log.map(({ daysAgo, ...e }, i): TeamChange => ({ ...e, id: `${id}-${i}`, at: ago(daysAgo * DAY) }))]));

  // The versions there are, and which each shop runs on; the shops see what is new as a day.
  const releases = invented.releases.map(({ daysAgo, notes }) => ({ id: ago(daysAgo * DAY).slice(0, 10), notes })) as Release[];
  const runs = Object.fromEntries([{ id: shop.id, on: invented.here }, ...(neighbours as Neighbour[]).filter((s) => s.id !== shop.id && s.on !== undefined)].map(({ id, on, stops }: { id: string; on?: number; stops?: boolean }): [string, LocalRun] => [id, { version: releases[on!]!.id, ...(stops ? { stops } : {}) }]));

  // Who waits for what; `mine` is the returning shopper's own, kept in their browser too.
  const alerts: AlertStore = { waiting: [], sent: [] };
  const kept: KeptAlert[] = [];
  for (const { id, color, size, price, people, daysAgo, mine } of ('alerts' in picks ? picks.alerts : []) as { id: string; color?: string; size?: string; price?: number; people: number; daysAgo: number; mine?: boolean }[]) {
    const data = piece(id);
    const variant = color && size ? variantKey(color, size) : undefined;
    for (let n = 0; n < people; n++) {
      const serial = String(alerts.waiting.length).padStart(3, '0');
      const alert: LocalAlert = {
        product: id, id: `${variant ? 'back' : 'price'}#${variant ?? ''}#preview${serial}`, key: `preview-${serial}`, kind: variant ? 'back' : 'price', ...(variant ? { variant } : { price: (price ?? data.price) * 100 }),
        at: ago(daysAgo * DAY - n * 47), channel: 'whatsapp', phone: `+33612345${serial}`, locale: shop.locales[0]!.id,
      };
      alerts.waiting.push(alert);
      if (!mine || n) continue;
      const photo = data.images.find((i) => i.color === color) ?? data.images[0]!;
      kept.push({ ...alert, name: data.name, brand: brands.get(data.brand)?.name ?? data.brand, image: (await getImage({ src: photo.src, width: 480, height: 480, fit: 'cover' })).src, path: `/products/${id}/`, ...(variant ? { colorLabel: data.colors.find((c) => c.id === color)!.label, size: size! } : {}) });
    }
  }

  // The shop's promo codes; days are counted from today, those gone by being negative.
  const day = (n: number) => dayAfter(new Date().toISOString().slice(0, 10), n);
  const promos: PromoStore = {
    used: {},
    codes: promoPicks.map(({ starts, ends, used = 0, off = 0, sold = 0, changes, ...p }) => ({
      ...p, ...(starts === undefined ? {} : { starts: day(starts) }), ...(ends === undefined ? {} : { ends: day(ends) }), rev: 'preview', used, off, sold,
      changes: changes.map(({ daysAgo, ...c }) => ({ at: ago(daysAgo * DAY), ...c })),
    })),
  };

  const viewed = picks.viewed.map(({ id, minutesAgo, firstMinutesAgo, count }) => ({ id: piece(id).id, at: ago(minutesAgo), first: ago(firstMinutesAgo), count }));
  return new Response(JSON.stringify({ address: picks.address, cart, orders, viewed, customers, team, versions, products, stock, cash, counted: Object.keys(first), alerts, kept, promos, drafts, places, shops, logs, releases, runs }), { headers: { 'content-type': 'application/json' } });
};
