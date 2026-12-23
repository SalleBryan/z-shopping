// What the courier's page makes of each answer from the API (infra/functions/handover.py).
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', () => ({ backendMode: 'aws', backend: { apiUrl: 'https://api.example.com' } }));
import { handover } from '@/lib/courier';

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
