import { getCollection, getEntry, type CollectionEntry } from 'astro:content';
import { DEFAULT_LOCALE, LOCALES, MESSAGES } from '@/lib/i18n';
import { tidyMeasures } from '@/lib/measures';
import { OFF_SALE, variantKey, type Availability } from '@/lib/inventory';
import { z } from 'astro/zod';
import { FEATURES, PLANS } from '@/lib/plan';
import { same } from '@/lib/same';
import { shop } from '@/lib/shop';
import { areaProblems, deliveryAreas, deliveryMethods } from '@/lib/delivery-areas';
import { guestRule, paymentMethods, shopPayments } from '@/lib/payments';
import { returnSteps, shopReturns } from '@/lib/returns';
import { orderStatuses } from '@/lib/site-data';
import locales from '@/data/locales.json';
import subdivisions from '@/data/address/subdivisions.json';
import admin from '@/data/admin.json';
import settingsJson from '@/data/settings.json';
import staff from '@/data/staff.json';
import releases from '@/data/releases.json';
import alerts from '@/data/alerts.json';
import promos from '@/data/promos.json';
import summary from '@/data/summary.json';
import messages from '@/data/messages.json';
import returnRights from '@/data/return-rights.json';
import returnRules from '@/data/return-steps.json';
import { rates } from '@/data/rates.json';
import zonesJson from '@/data/timezones.json';
import { askOffers } from '../../published.mjs';

const localized = z.union([z.string().min(1), z.record(z.string(), z.string().min(1))]);
const slug = z.string().regex(/^[a-z0-9-]+$/);
const countryCodes = z.array(z.string().regex(/^[A-Z]{2}$/)).min(1);
/** Build-time checks for the small data files islands import directly. */
const permissionIds = z.array(z.enum(staff.permissions.map((p) => p.id)));
const siteDataSchemas = {
  shop: z.strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    wordmark: z.string().min(1).optional(),
    description: localized,
    url: z.url(),
    plan: z.enum(PLANS),
    extras: z.array(z.enum(Object.keys(FEATURES))).optional(),
    suspended: z.boolean().optional(),
    // Checked by src/lib/settings.ts and the API, which is where one comes from.
    emblem: z.looseObject({ frame: z.string(), ground: z.string(), metal: z.string() }).optional(),
    themeSeed: z.string().regex(/^#[0-9a-f]{6}$/i),
    country: z.string().regex(/^[A-Z]{2}$/),
    // Prices are converted from it, so it needs a rate.
    currency: z.enum(Object.keys(rates)),
    locales: z.array(z.strictObject({ id: z.enum(locales.map((l) => l.id)), intl: z.string() })).min(1),
    maxQuantityPerLine: z.number().int().positive(),
    lowStockThreshold: z.number().int().nonnegative(),
    // Longer than the slowest payment page (31 minutes, infra/functions/payment_providers.py).
    holds: z.strictObject({ minutes: z.number().int().min(35), unpaidOrders: z.number().int().positive() }),
    // Enough digits, and few enough tries, that guessing is hopeless.
    handover: z.strictObject({ digits: z.number().int().min(4).max(8), tries: z.number().int().min(3).max(10), days: z.number().int().min(1).max(60) }),
    loyaltyTiers: z.array(z.object({ id: z.string(), label: localized, minSpend: z.number().nonnegative() })).min(1).optional(),
    business: z
      .strictObject({
        name: z.string().min(1),
        address: z.array(z.string().min(1)).min(1),
        phone: z.string().min(1).optional(),
        whatsapp: z.string().regex(/^\+/, 'must start with + and the country code').optional(),
        email: z.email().optional(),
        ids: z.array(z.strictObject({ label: localized, value: z.string().min(1) })).min(1).optional(),
      })
      .optional(),
    place: z
      .strictObject({
        visits: z.enum(settingsJson.fields['shop.place'].fields.visits.of),
        address: z.array(z.string().min(1)).min(1).optional(),
        landmark: localized.optional(),
        point: z.string().regex(new RegExp(settingsJson.fields['shop.place'].fields.point.pattern), 'must be a latitude and a longitude').optional(),
      })
      .optional(),
    hours: z.strictObject({ days: z.array(z.array(z.tuple([z.string(), z.string()]))).length(7), zone: z.enum(Object.keys(zonesJson.zones)).optional() }).optional(),
  }),
  shipping: z.strictObject({
    methods: z.array(z.strictObject({ id: slug, icon: z.string(), label: localized })).min(1),
    areas: z
      .array(
        z.strictObject({
          id: slug,
          countries: z.union([z.literal('*'), countryCodes]),
          except: countryCodes.optional(),
          regions: z.array(z.string().min(1)).min(1).optional(),
          cities: z.array(z.string().min(1)).min(1).optional(),
          postcodes: z.array(z.string().regex(/^[A-Z0-9]+$/, 'must be capitals and digits without spaces')).min(1).optional(),
          methods: z.record(
            z.string(),
            z.strictObject({
              price: z.number().int().nonnegative(),
              freeOver: z.number().int().positive().optional(),
              days: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]).refine(([from, to]) => from <= to, 'must go from the shortest to the longest'),
            }),
          ),
        }),
      )
      .min(1),
  }),
  payments: z
    .array(z.strictObject({ id: z.enum(paymentMethods.map((m) => m.id)), provider: slug.optional(), areas: z.array(slug).min(1).optional(), upTo: z.number().int().positive().optional(), first: z.union([z.literal('delivery'), z.literal(settingsJson.fields['payments.methods'].first)]).optional() }))
    .min(1),
  paymentMethods: z.array(z.strictObject({ id: z.string(), online: z.boolean(), icon: z.string(), label: localized })).min(1),
  messages: z.strictObject({
    _comment: z.string(),
    channels: z.array(z.strictObject({ id: slug, icon: z.string(), label: localized })).min(1),
    lateHour: z.number().int().min(0).max(23),
    stop: localized,
    events: z.record(slug, z.strictObject({ when: z.array(z.enum(orderStatuses.map((s) => s.id))).min(1), text: localized })),
    // Asked for on a product (src/lib/alerts.ts).
    alerts: z.strictObject({ back: z.strictObject({ text: localized }), price: z.strictObject({ text: localized }) }),
    // What the shop did to a return; the customer's own steps are not told to them.
    returns: z.partialRecord(z.enum(returnSteps.map((s) => s.id)), localized),
  }),
  alerts: z.strictObject({
    _comment: z.string(),
    leastDrop: z.number().int().min(1).max(90),
    perPiece: z.number().int().positive(),
    waveHours: z.number().positive(),
    hours: z.tuple([z.number().int().min(0).max(23), z.number().int().min(1).max(24)]).refine(([from, to]) => from < to, 'must go from the morning to the evening'),
    keptDays: z.number().int().positive(),
    mostPerPhone: z.number().int().positive(),
    perRun: z.number().int().positive(),
    tries: z.number().int().positive(),
  }),
  promos: z.strictObject({
    _comment: z.string(),
    gives: z.array(z.strictObject({ id: z.enum(['percent', 'amount', 'delivery']), icon: z.string() })).min(1),
    who: z.array(z.strictObject({ id: z.enum(['all', 'once', 'new']), icon: z.string() })).min(1),
    code: z.strictObject({ min: z.number().int().min(3), max: z.number().int().max(30) }).refine(({ min, max }) => min < max, 'the shortest must be shorter than the longest'),
    percent: z.strictObject({ max: z.number().int().min(1).max(100), steps: z.array(z.number().int().positive()).min(1) }).refine(({ max, steps }) => steps.every((n) => n <= max), 'offers more than the highest percentage'),
    mostOff: z.number().int().min(1).max(100),
    days: z.array(z.number().int().positive()).min(1),
    most: z.number().int().positive(),
    codes: z.number().int().positive(),
    historySize: z.number().int().positive(),
    suggest: z.record(z.enum(['percent', 'amount', 'delivery', 'new']), z.string().regex(/^[A-Z]{3,10}$/)),
  }),
  summary: z.strictObject({
    _comment: z.string(),
    chart: z.literal(14),
    days: z.number().int().positive(),
    usual: z.strictObject({ over: z.number().int().positive(), from: z.number().int().positive(), sold: z.number().int().positive(), by: z.number().positive().max(1) }),
    costKnown: z.number().positive().max(1),
    best: z.number().int().positive(),
    uncosted: z.number().int().positive(),
    costsKept: z.number().int().positive(),
    costFixHours: z.number().int().positive(),
    cashOld: z.number().int().positive(),
    low: z.number().int().positive(),
  }),
  admin: z.strictObject({
    _comment: z.string(),
    pageSize: z.number().int().min(1).max(100),
    searchDepth: z.number().int().positive(),
    views: z.array(z.strictObject({ id: slug, statuses: z.array(z.enum(orderStatuses.map((s) => s.id))), returns: z.boolean().optional(), first: z.enum(['oldest', 'newest']), count: z.boolean(), label: localized })).min(1),
    customerCancels: z.strictObject({ now: z.array(z.enum(orderStatuses.map((s) => s.id))), ask: z.array(z.enum(orderStatuses.map((s) => s.id))) }),
    courier: z.strictObject({ refreshSeconds: z.number().int().min(5), problems: z.array(z.strictObject({ id: slug, cash: z.boolean().optional(), cancel: slug.optional(), label: localized })).min(1) }),
    cancelReasons: z.array(z.strictObject({ id: slug, when: z.array(z.enum(orderStatuses.map((s) => s.id))).min(1), resell: z.boolean().optional(), keeps: z.enum(['always', 'unlessLaw']).optional(), label: localized, told: localized })).min(1),
  }),
  staff: z.strictObject({
    _comment: z.string(),
    permissions: z.array(z.strictObject({ id: z.string(), icon: z.string(), label: localized })).min(1),
    roles: z
      .array(z.strictObject({ id: slug, icon: z.string(), can: permissionIds.min(1), may: permissionIds, twoStep: z.boolean().optional(), onePlace: z.boolean().optional(), label: localized, text: localized }))
      .min(1)
      .refine((all) => all.some((r) => r.id === 'owner' && r.twoStep && r.can.includes('team.manage')), 'must have an owner, with a second step, who manages the team'),
    platform: z.strictObject({ can: z.array(z.string()).min(1), visiting: permissionIds, everywhere: z.array(z.string()).min(1), suspendFor: z.array(z.strictObject({ id: slug, icon: z.string(), label: localized, text: localized })).min(1), setup: z.strictObject({ minutes: z.number().int().positive(), stuckMinutes: z.number().int().positive() }), twoStep: z.boolean(), label: localized }),
    supportDays: z.array(z.number().int().positive()).min(1),
    inviteDays: z.number().int().min(1).max(365),
    quietDays: z.number().int().positive(),
    logSize: z.number().int().positive().max(100),
    invitation: z.strictObject({ subject: localized, text: localized.refine((v) => typeof v !== 'string' && Object.values(v).every((x) => x.includes('{password}') && x.includes('{email}')), 'must hold {email} and {password}') }),
  }),
  // Shops are updated in this order, so each version comes once and the newest first.
  releases: z.strictObject({
    _comment: z.string(),
    releases: z
      .array(z.strictObject({ id: z.string().regex(/^\d{4}-\d{2}-\d{2}(\.[1-9]\d?)?$/), notes: z.array(z.strictObject({ icon: z.string(), for: z.enum(['customers', 'team']), feature: z.enum(Object.keys(FEATURES)).optional(), text: localized })).min(1) }))
      .min(1)
      .refine((all) => all.every((r, i) => !i || r.id.localeCompare(all[i - 1]!.id, 'en', { numeric: true }) < 0), 'must go from the newest to the oldest, each once'),
  }),
  settings: z.strictObject({
    _comment: z.string(),
    historySize: z.number().int().min(1).max(100),
    promiseMinutes: z.number().int().positive(),
    updateMinutes: z.number().int().positive(),
    earlier: z.number().int().positive(),
    pages: z.array(z.strictObject({ id: slug, path: z.string().regex(/^\/admin\/settings\/([a-z]+\/)?$/), icon: z.string() })).min(1),
    sections: z.array(z.strictObject({ id: slug, page: z.enum(settingsJson.pages.map((p) => p.id)), icon: z.string(), fields: z.array(z.enum(Object.keys(settingsJson.fields))).min(1) })).min(1),
    // What each type holds is checked by the examples (settings.cases.json).
    fields: z.record(z.string().regex(/^(shop|home|returns|shipping|payments)\.\w+$/), z.looseObject({ type: z.enum(['words', 'line', 'colour', 'emblem', 'group', 'rows', 'number', 'choice', 'choices', 'order', 'department', 'piece', 'pieces', 'areas', 'methods', 'payments', 'hours']) })),
  }),
  returns: z.strictObject({
    _comment: z.string(),
    days: z.number().int().positive(),
    refundDays: z.number().int().positive(),
    sendBack: z.enum(['customer', 'shop']),
    outcomes: z.array(z.enum(['refund', 'exchange'])).min(1),
  }),
  returnSteps: z.strictObject({
    _comment: z.string(),
    noteLength: z.number().int().positive(),
    reasons: z.array(z.strictObject({ id: z.string(), ours: z.boolean().optional(), resell: z.boolean().optional(), label: localized })).min(1),
    steps: z.array(z.strictObject({ id: z.string(), step: z.number().int(), next: z.array(z.enum(returnSteps.map((s) => s.id))), icon: z.string(), label: localized, note: localized })).min(1),
  }),
  returnRights: z.strictObject({
    _comment: z.string(),
    rules: z.record(
      slug,
      z.strictObject({
        days: z.number().int().positive(),
        working: z.boolean().optional(),
        refund: z.strictObject({ days: z.number().int().positive(), working: z.boolean().optional() }).optional(),
        sendBack: z.enum(['customer', 'shop']),
        delivery: z.boolean().optional(),
        law: z.string().min(1),
        source: z.url(),
      }),
    ),
    countries: z.record(z.string().regex(/^[A-Z]{2}$/), z.enum(Object.keys(returnRights.rules))),
  }),
  statuses: z.array(z.object({ id: z.string(), step: z.number().int(), icon: z.string(), label: localized, note: localized })).min(1),
};

export type Category = CollectionEntry<'categories'>['data'];
export type Brand = CollectionEntry<'brands'>['data'];
export type Product = CollectionEntry<'products'> & {
  data: {
    /** Among the featured ones of the home page; they come first in lists too. */
    featured: boolean;
  };
};

let checked: Promise<void> | undefined;

/** Every localised value inside `value`, with where it sits, for the translation check. */
function* localizedValues(value: unknown, path: string): Generator<[string, Record<string, unknown>]> {
  if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) yield* localizedValues(v, `${path}[${i}]`);
  } else if (value && typeof value === 'object' && !('fsPath' in value)) {
    const obj = value as Record<string, unknown>;
    if (DEFAULT_LOCALE in obj && Object.values(obj).every((v) => typeof v === 'string')) yield [path, obj];
    else for (const [k, v] of Object.entries(obj)) yield* localizedValues(v, `${path}.${k}`);
  }
}

/** Fails the build if data points at something that does not exist, or a translation is missing. */
function validate(): Promise<void> {
  checked ??= (async () => {
    const [categories, brands, products, stock, home] = await Promise.all([
      getCollection('categories'),
      getCollection('brands'),
      getCollection('products'),
      getCollection('availability'),
      getEntry('home', 'home'),
    ]);
    const problems: string[] = [];
    for (const [name, schema, data] of [
      ['shop.json', siteDataSchemas.shop, shop],
      ['shipping.json', siteDataSchemas.shipping, { methods: deliveryMethods, areas: deliveryAreas }],
      ['payments.json', siteDataSchemas.payments, shopPayments],
      ['payments.json, guests', z.enum(['anyone', 'online', 'account']), guestRule],
      ['payment-methods.json', siteDataSchemas.paymentMethods, paymentMethods],
      ['order-statuses.json', siteDataSchemas.statuses, orderStatuses],
      ['messages.json', siteDataSchemas.messages, messages],
      ['alerts.json', siteDataSchemas.alerts, alerts],
      ['promos.json', siteDataSchemas.promos, promos],
  ['summary.json', siteDataSchemas.summary, summary],
      ['admin.json', siteDataSchemas.admin, admin],
      ['staff.json', siteDataSchemas.staff, staff],
      ['releases.json', siteDataSchemas.releases, releases],
      ['settings.json', siteDataSchemas.settings, settingsJson],
      ['returns.json', siteDataSchemas.returns, shopReturns],
      ['return-steps.json', siteDataSchemas.returnSteps, returnRules],
      ['return-rights.json', siteDataSchemas.returnRights, returnRights],
    ] as const) {
      const result = schema.safeParse(data);
      if (!result.success) problems.push(`${name}: ${result.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    }
    const regionCodes = Object.fromEntries(Object.entries(subdivisions.countries).map(([c, list]) => [c, list.map(([code]) => code!)]));
    if (!problems.length) problems.push(...areaProblems(deliveryAreas, deliveryMethods, regionCodes));
    for (const p of shopPayments) {
      const online = paymentMethods.find((m) => m.id === p.id)?.online;
      if (online !== undefined && online !== !!p.provider) problems.push(`payments.json: ${p.id} ${online ? 'needs a provider' : 'is not paid online, so it has no provider'}`);
      if (p.first !== undefined && (online || !shopPayments.some((x) => x.provider))) problems.push(`payments.json: ${p.id} asks for a part first, which needs a way to pay online beside one that is not`);
      for (const area of p.areas ?? []) if (!deliveryAreas.some((a) => a.id === area)) problems.push(`payments.json: ${p.id} names an unknown area "${area}"`);
    }
    const byId = new Map(categories.map((c) => [c.id, c.data]));
    const brandIds = new Set(brands.map((b) => b.id));
    for (const { data: b } of brands)
      for (const c of b.categories) if (!byId.has(c)) problems.push(`brand ${b.id}: unknown category "${c}"`);
    for (const { data: p } of products) {
      const category = byId.get(p.category);
      if (!category) problems.push(`${p.id}: unknown category "${p.category}"`);
      else if (!category.subcategories.some((s) => s.id === p.subcategory))
        problems.push(`${p.id}: "${p.subcategory}" is not a subcategory of ${p.category}`);
      if (!brandIds.has(p.brand)) problems.push(`${p.id}: unknown brand "${p.brand}" (add it to brands.json)`);
      const colours = new Set(p.colors.map((c) => c.id));
      for (const img of p.images)
        if (img.color && !colours.has(img.color)) problems.push(`${p.id}: photo colour "${img.color}" is not one of its colours`);
      // What staff publish was checked by the API.
      if (p.measures && !p.edition && !same(tidyMeasures(p), p.measures)) problems.push(`${p.id}: measures must be of its own sizes and kind, in millimetres, as src/data/measures.json allows`);
      if (p.tag && !MESSAGES[DEFAULT_LOCALE]?.[`tag.${p.tag}`]) problems.push(`${p.id}: tag "${p.tag}" has no tag.${p.tag} message`);
    }
    for (const { data: s } of stock) {
      const p = products.find((x) => x.id === s.id)?.data;
      if (!p) problems.push(`availability: unknown product "${s.id}"`);
      // Staff may have taken a colour or a size away since the stock was opened.
      else if (!p.edition)
        for (const v of s.variants)
          if (!p.colors.some((c) => c.id === v.color) || !p.sizes.includes(v.size))
            problems.push(`availability ${s.id}: no variant ${v.color} / ${v.size}`);
    }
    if (home) {
      const ids = new Set(products.map((p) => p.id));
      const { cover, tiles, spotlight, featured, editorial, showcase } = home.data;
      for (const id of [...(spotlight ? [spotlight] : []), ...featured.pieces, ...editorial.pieces]) if (!ids.has(id)) problems.push(`home: unknown product "${id}"`);
      // One with nothing on sale is left out by the page (src/lib/home.ts).
      for (const c of [cover.category, editorial.category, showcase, ...tiles.map((x) => x.category)]) if (!byId.has(c)) problems.push(`home: unknown category "${c}"`);
      for (const b of home.data.footerBrands) if (!brandIds.has(b)) problems.push(`home: unknown brand "${b}"`);
      for (const s of home.data.authShowcase) {
        const p = products.find((x) => x.id === s.product);
        if (!p) problems.push(`home: unknown showcase product "${s.product}"`);
        else if (!p.data.images[s.image] && !p.data.edition) problems.push(`home: ${s.product} has no photo ${s.image}`);
      }
    } else problems.push('home.json has nothing in it');

    // Every language has every catalogue translation and every UI message.
    const sources: [string, unknown][] = [
      ['shop', shop],
      ['taxonomy', categories.map((c) => c.data)],
      ['products', products.map((p) => p.data)],
      ['home', home?.data],
      ['shipping', deliveryMethods],
      ['payment-methods', paymentMethods],
      ['order-statuses', orderStatuses],
      ['messages', messages],
      ['admin', admin],
      ['staff', staff],
      ['return-steps', returnRules],
    ];
    for (const [name, data] of sources)
      for (const [path, value] of localizedValues(data, name))
        for (const l of LOCALES) if (!value[l.id]) problems.push(`${path}: no "${l.id}" translation`);
    const keys = Object.keys(MESSAGES[DEFAULT_LOCALE] ?? {});
    for (const l of LOCALES) {
      const messages = MESSAGES[l.id];
      if (!messages) problems.push(`src/i18n/${l.id}.json is missing`);
      else for (const k of keys) if (!(k in messages)) problems.push(`src/i18n/${l.id}.json: no "${k}"`);
    }

    if (problems.length) throw new Error(`Catalogue data has problems:\n  ${problems.join('\n  ')}`);
  })();
  return checked;
}

/** The departments this shop has something in, in menu order. */
export async function getCategories(): Promise<Category[]> {
  await validate();
  const used = new Set((await getCollection('products')).map((p) => p.data.category));
  return (await getAllCategories()).filter((c) => used.has(c.id));
}
/** Those with no product too: one can be added to them. */
export async function getAllCategories(): Promise<Category[]> {
  return (await getCollection('categories')).map((c) => c.data).sort((a, b) => a.order - b.order);
}

export async function getCategory(id: string): Promise<Category> {
  const category = (await getCategories()).find((c) => c.id === id);
  if (!category) throw new Error(`Unknown category "${id}"`);
  return category;
}

/** Every brand; the shop's own label, which wears its emblem, goes by the name the shop has now. */
export async function getBrands(): Promise<Brand[]> {
  await validate();
  return (await getCollection('brands')).map(({ data }) => (data.house && 'emblem' in data.mark ? { ...data, name: shop.name } : data));
}

/**
 * Whether the shop carries other houses' brands. A shop selling only its own
 * label has no use for a brands page, so links to it are left out.
 */
export async function sellsBrands(): Promise<boolean> {
  const own = new Set((await getBrands()).filter((b) => b.house).map((b) => b.id));
  return (await getProducts()).some((p) => !own.has(p.data.brand));
}

export async function getBrandMap(): Promise<Map<string, Brand>> {
  return new Map((await getBrands()).map((b) => [b.id, b]));
}

// The file has the prices the shop was set up with. Staff change them, and hide
// products, on the Products page, so a build asks the API for both; `astro dev`
// corrects its pages in the browser (src/scripts/prices.ts).
let now: Promise<Product[]> | undefined;
/** Every product, also what the staff took off sale. */
export function getAllProducts(): Promise<Product[]> {
  const read = async () => {
    await validate();
    const [all, home] = await Promise.all([getCollection('products'), getHome()]);
    const featured = new Set(home.featured.pieces);
    const offers = await askOffers(import.meta.env.PROD ? import.meta.env.PUBLIC_API_URL : undefined, all.map((p) => p.id));
    return all.map((p) => ({ ...p, data: { ...p.data, ...offers[p.id], featured: featured.has(p.id) } }));
  };
  // The dev server takes up a changed file at the next page.
  return import.meta.env.PROD ? (now ??= read()) : read();
}
/** The products on sale. */
export async function getProducts(filter?: (p: Product) => boolean): Promise<Product[]> {
  const all = await getAllProducts();
  return all.filter((p) => !p.data.hidden && (!filter || filter(p)));
}

/** The stock snapshot per product id, in the shape islands use. */
export async function getAvailability(): Promise<Record<string, Availability>> {
  await validate();
  const out: Record<string, Availability> = {};
  for (const { data } of await getCollection('availability'))
    out[data.id] = Object.fromEntries(data.variants.map((v) => [variantKey(v.color, v.size), v.quantity]));
  for (const p of await getAllProducts()) if (p.data.hidden) out[p.id] = OFF_SALE;
  return out;
}

/** The home page as the shop arranged it. */
export async function getHome() {
  await validate();
  return (await getEntry('home', 'home'))!.data;
}

/** As many as the showcase has when the shop picked none. */
const SHOWN = 5;
/** The products of the sign-in showcase, each with its photo: those picked in home.json, or the first ones on sale. */
export async function getShowcase() {
  const [home, all] = await Promise.all([getHome(), getAllProducts()]);
  const picks = home.authShowcase.length ? home.authShowcase : all.filter((p) => !p.data.hidden).slice(0, SHOWN).map((p) => ({ product: p.id, image: 0 }));
  return picks.map(({ product, image }) => {
    const { data } = all.find((p) => p.id === product)!;
    // Staff may have taken that photo away.
    return { product: data, photo: data.images[image] ?? data.images[0]! };
  });
}

/** Subcategories that currently have products, with counts, in taxonomy order. */
export function stockedSubcategories(category: Category, products: Product[]) {
  return category.subcategories
    .map((s) => ({ ...s, count: products.filter((p) => p.data.subcategory === s.id).length }))
    .filter((s) => s.count > 0);
}
