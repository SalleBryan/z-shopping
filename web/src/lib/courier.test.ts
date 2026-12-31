// What the courier's page makes of each answer from the API (infra/functions/handover.py).
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', () => ({ backendMode: 'aws', backend: { apiUrl: 'https://api.example.com' } }));
import { courierProblems, handover, keepParcel, keptParcel, type Parcel } from '@/lib/courier';
import { shop } from '@/lib/shop';

const answer = (status: number, body: unknown) => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());

it('keeps the secret out of the address', async () => {
  const parcel = { orderId: 'x', status: 'DELIVERED', deliveredAt: '2026-12-23T10:00:00Z' };
  const fetch = answer(200, parcel);
  expect(await handover({ token: 'secret', code: '4821' })).toEqual(parcel);
  const [url, init] = fetch.mock.calls[0]!;
  expect(url).toBe('https://api.example.com/handover');
  expect(JSON.parse(String(init.body))).toEqual({ token: 'secret', code: '4821' });
});

it.each([
  [409, { code: 'wrong', triesLeft: 3 }, 'wrong', 3],
  [409, { code: 'locked', triesLeft: 0 }, 'locked', 0],
  [409, { code: 'cancelled', orderId: 'x' }, 'cancelled', undefined],
  [404, {}, 'gone', undefined],
  [500, {}, 'generic', undefined],
])('tells %i apart', async (status, body, problem, triesLeft) => {
  answer(status, body);
  await expect(handover({ token: 'secret' })).rejects.toMatchObject({ problem, triesLeft });
});

it('says so when there is no connection', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
  await expect(handover({ token: 'secret' })).rejects.toMatchObject({ problem: 'offline' });
});

it('keeps a parcel on the phone until it is delivered, or its link ran out', () => {
  const held = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v), removeItem: (k: string) => void held.delete(k) });
  const parcel = { orderId: 'x', status: 'SHIPPED', address: { name: 'Lea', country: 'FR' }, items: [], triesLeft: 5 } as unknown as Parcel;
  const now = Date.parse('2026-12-31T10:00:00Z');
  keepParcel('a', parcel, now);
  keepParcel('b', parcel, now);
  expect(keptParcel('a', now)).toEqual({ at: '2026-12-31T10:00:00.000Z', parcel });
  keepParcel('a', { orderId: 'x', status: 'DELIVERED', deliveredAt: '2026-12-31T11:00:00Z' }, now);
  expect(keptParcel('a', now)).toBeUndefined();
  expect(keptParcel('b', now)).toBeDefined();
  expect(keptParcel('b', now + shop.handover.days * 86_400_000)).toBeUndefined();
  keepParcel('b', undefined, now);
  expect(held.size).toBe(0);
});

it('has a reason for each thing that can go wrong at the door', () => {
  expect(new Set(courierProblems.map((p) => p.id)).size).toBe(courierProblems.length);
  expect(courierProblems.some((p) => p.id === 'locked')).toBe(false);
});
