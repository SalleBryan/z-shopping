// What the returning shopper has done in this shop, for the dev personas: the
// picks are in the shop's persona.json, and names, prices and photos come from
// its real catalogue. Served at /__dev/persona.json on the dev server only
// (astro.config.mjs injects it).
import type { APIRoute } from 'astro';
import { getImage } from 'astro:assets';
import type { Order } from '@/lib/account';
import { getBrandMap, getProducts } from '@/lib/catalog';
import { shop } from '@/lib/shop';
import { deliveryOptions } from '@/lib/delivery-areas';
import { oursToPay, refundOf, shopReturns, type OrderReturn, type ReturnItem } from '@/lib/returns';
import { paymentMethod, waysToPay } from '@/lib/payments';
import picks from '@shop/persona.json';

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const DAY = 24 * 60;

/** An order in persona.json; returns are listed as asked for, with a step a day until yesterday. */
interface Pick {
  code: string;
  daysAgo: number;
  steps: string[];
  items: { id: string; size: string; color: string; quantity: number }[];
  returns?: { steps: { status: string; note?: string }[]; outcome: OrderReturn['outcome']; items: ReturnItem[] }[];
  tracking?: Order['tracking'];
  handover?: Order['handover'];
}

export const GET: APIRoute = async () => {
  const [products, brands] = await Promise.all([getProducts(), getBrandMap()]);
  const piece = (id: string) => {
    const found = products.find((p) => p.id === id);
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

  const orders = (picks.orders as Pick[]).map(({ code, daysAgo, steps, items, returns, ...rest }: Pick): Order => {
    const lines = items.map(({ id, ...line }) => ({ productId: id, name: piece(id).name, ...line, unitPriceCents: piece(id).price * 100 }));
    const itemsCents = lines.reduce((n, l) => n + l.unitPriceCents * l.quantity, 0);
    const delivery = deliveryOptions(picks.address, itemsCents / 100)[0]!;
    const shippingCents = delivery.cost * 100;
    const createdAt = ago(daysAgo * DAY);
    const cents = itemsCents + shippingCents;
    // Paid online or on delivery, as the steps say; not picked yet while it waits.
    const online = steps.includes('PAID') || (steps.includes('CONFIRMED') ? false : undefined);
    const way = waysToPay({ payer: picks.address.country, receiver: picks.address.country, area: delivery.area, cents }).find((w) => paymentMethod(w.method)?.online === online);
    const order: Order = {
      orderId: `${createdAt.replace(/[-:]/g, '').slice(0, 15)}-${code}`,
      status: steps.at(-1)!,
      createdAt,
      items: lines,
      itemsCents,
      shippingCents,
      totalCents: cents,
      currency: shop.currency,
      shipping: { method: delivery.method.id, area: delivery.area, days: delivery.days, address: picks.address },
      ...(way ? { payment: { ...way, ...(online ? { attempts: [{ ...way, id: `preview-${code}`, at: createdAt, url: '', state: 'paid' as const }] } : {}) } } : {}),
      history: steps.map((status, i) => ({ status, at: ago((daysAgo - i * 0.6) * DAY) })),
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
  });

  const viewed = picks.viewed.map(({ id, minutesAgo, firstMinutesAgo, count }) => ({ id: piece(id).id, at: ago(minutesAgo), first: ago(firstMinutesAgo), count }));
  return new Response(JSON.stringify({ address: picks.address, cart, orders, viewed }), { headers: { 'content-type': 'application/json' } });
};
