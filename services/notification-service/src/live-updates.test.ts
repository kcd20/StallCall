import type { OrderStatusChanged } from '@stallcall/shared';
import { describe, expect, it } from 'vitest';
import { createLiveUpdates, type OrderChange } from './live-updates.js';

const STALL = '11111111-1111-4111-8111-111111111111';
const ORDER = '22222222-2222-4222-8222-222222222222';
const CHECKOUT = '33333333-3333-4333-8333-333333333333';

function event(overrides: Partial<OrderStatusChanged> = {}): OrderStatusChanged {
  return {
    type: 'OrderStatusChanged',
    eventId: crypto.randomUUID(),
    occurredAt: '2026-12-08T05:00:00.000Z',
    orderId: ORDER,
    stallId: STALL,
    checkoutId: CHECKOUT,
    previousStatus: 'RECEIVED',
    newStatus: 'PREPARING',
    ...overrides,
  };
}

describe('live updates', () => {
  it("tells the order's stall, checkout and order watchers, and no one else", () => {
    const live = createLiveUpdates();
    const heard: Record<string, OrderChange[]> = { stall: [], checkout: [], order: [], other: [] };
    live.subscribe(`stall:${STALL}`, (c) => heard.stall!.push(c));
    live.subscribe(`checkout:${CHECKOUT}`, (c) => heard.checkout!.push(c));
    live.subscribe(`order:${ORDER}`, (c) => heard.order!.push(c));
    live.subscribe(`stall:${crypto.randomUUID()}`, (c) => heard.other!.push(c));

    live.publish(event());

    const change = { orderId: ORDER, stallId: STALL, checkoutId: CHECKOUT, status: 'PREPARING' };
    expect(heard).toEqual({ stall: [change], checkout: [change], order: [change], other: [] });
  });

  it('skips checkout watchers for an order placed on its own', () => {
    const live = createLiveUpdates();
    const heard: OrderChange[] = [];
    live.subscribe(`checkout:${CHECKOUT}`, (c) => heard.push(c));
    live.subscribe(`stall:${STALL}`, (c) => heard.push(c));

    live.publish(event({ checkoutId: null }));

    expect(heard).toHaveLength(1);
    expect(heard[0]!.checkoutId).toBeNull();
  });

  it('tells every watcher of the same stall, until they unsubscribe', () => {
    const live = createLiveUpdates();
    const tablet: OrderChange[] = [];
    const phone: OrderChange[] = [];
    const stopTablet = live.subscribe(`stall:${STALL}`, (c) => tablet.push(c));
    live.subscribe(`stall:${STALL}`, (c) => phone.push(c));
    expect(live.watcherCount).toBe(2);

    live.publish(event());
    stopTablet();
    stopTablet(); // a second call changes nothing
    live.publish(event({ newStatus: 'READY' }));

    expect(tablet.map((c) => c.status)).toEqual(['PREPARING']);
    expect(phone.map((c) => c.status)).toEqual(['PREPARING', 'READY']);
    expect(live.watcherCount).toBe(1);
  });

  it('keeps a new watcher when an old one unsubscribes twice', () => {
    const live = createLiveUpdates();
    const stopOld = live.subscribe(`order:${ORDER}`, () => {});
    stopOld();
    const heard: OrderChange[] = [];
    live.subscribe(`order:${ORDER}`, (c) => heard.push(c));

    stopOld();
    live.publish(event());

    expect(heard).toHaveLength(1);
  });
});
