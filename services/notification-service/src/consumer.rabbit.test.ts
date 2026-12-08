import { EVENTS_EXCHANGE, type OrderStatusChanged } from '@stallcall/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Connection, type Publisher } from 'rabbitmq-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createEventConsumer, type EventConsumer } from './consumer.js';
import { createLiveUpdates, type OrderChange } from './live-updates.js';

// Runs the real consumer against a real RabbitMQ: the half of the event flow
// that notification-service owns. order-service has the other half
// (events.rabbit.test.ts), which checks what its publisher sends.
const url = process.env.TEST_RABBITMQ_URL;
// Skipping silently in CI would hide that these tests never ran.
if (!url && process.env.CI) throw new Error('TEST_RABBITMQ_URL must be set in CI');

function event(overrides: Partial<OrderStatusChanged> = {}): OrderStatusChanged {
  return {
    type: 'OrderStatusChanged',
    eventId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    orderId: crypto.randomUUID(),
    stallId: crypto.randomUUID(),
    checkoutId: null,
    previousStatus: 'PREPARING',
    newStatus: 'READY',
    ...overrides,
  };
}

describe.skipIf(!url)('RabbitMQ consumer (real broker)', () => {
  const liveUpdates = createLiveUpdates();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  let consumer: EventConsumer;
  let sender: Connection;
  let publisher: Publisher;

  beforeAll(async () => {
    consumer = createEventConsumer(url!, liveUpdates.publish, log as unknown as FastifyBaseLogger);
    await consumer.ready;

    // A stand-in for order-service, publishing the way it does.
    sender = new Connection(url!);
    publisher = sender.createPublisher({
      confirm: true,
      exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
    });
  });

  afterAll(async () => {
    await publisher?.close();
    await sender?.close();
    await consumer?.close();
  });

  const send = (body: unknown) =>
    publisher.send({ exchange: EVENTS_EXCHANGE, routingKey: 'OrderStatusChanged' }, body);

  // Resolves with the first change for `stallId`, as a stall's board would see it.
  function nextChangeFor(stallId: string): Promise<OrderChange> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('No change arrived')), 5000);
      const stop = liveUpdates.subscribe(`stall:${stallId}`, (change) => {
        clearTimeout(timer);
        stop();
        resolve(change);
      });
    });
  }

  it("passes an event from the exchange to the stall's watchers", async () => {
    const sent = event({ checkoutId: crypto.randomUUID() });
    const arriving = nextChangeFor(sent.stallId);

    await send(sent);

    expect(await arriving).toEqual({
      orderId: sent.orderId,
      stallId: sent.stallId,
      checkoutId: sent.checkoutId,
      status: 'READY',
    });
  });

  it('drops a broken message and carries on with the next one', async () => {
    const good = event();
    const arriving = nextChangeFor(good.stallId);

    await send({ ...event({ stallId: good.stallId }), newStatus: 'EATEN' });
    await send(good);

    // Only the good one gets through, and the broken one didn't block it.
    expect((await arriving).orderId).toBe(good.orderId);
    expect(log.warn).toHaveBeenCalledWith(
      expect.anything(),
      'Dropped an invalid OrderStatusChanged message',
    );
  });
});
