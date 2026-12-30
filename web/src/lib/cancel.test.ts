import { expect, it } from 'vitest';
import type { Order } from '@/lib/account';
import { cancelWay } from '@/lib/cancel';
import cases from '@/lib/cancel.cases.json';

it.each(cases)('$why', ({ steps, attempts, packed, first, how }) => {
  const order = {
    status: steps.at(-1),
    history: steps.map((status) => ({ status, at: '2026-12-01T10:00:00.000Z' })),
    payment: { method: 'cash', currency: 'EUR', amount: '5', ...(first ? { first: {} } : {}), ...(attempts ? { attempts: attempts.map((state) => ({ state: state === 'closed' ? 'open' : state, until: state === 'closed' ? '2026-12-01T10:30:00.000Z' : '2026-12-01T11:30:00.000Z' })) } : {}) },
    held: [{ productId: 'polo', color: 'black', size: 'M', quantity: 1, ...(packed ? { packed } : {}) }],
  } as unknown as Order;
  expect(cancelWay(order, Date.parse('2026-12-01T11:00:00.000Z')) ?? null).toBe(how);
});
