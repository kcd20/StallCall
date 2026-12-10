import { EVENTS_EXCHANGE, type PaymentFailed, type PaymentSucceeded } from '@stallcall/shared';
import { Connection, type Publisher } from 'rabbitmq-client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { MarkPaidResult, OrderStore } from './order-store.js';
import { createPaymentConsumer, type PaymentConsumer } from './payment-consumer.js';

// Runs the real consumer against a real RabbitMQ. The database is a fake: the
// question here is which messages reach the handler, and when.
const url = process.env.TEST_RABBITMQ_URL;
// Skipping silently in CI would hide that these tests never ran.
if (!url && process.env.CI) throw new Error('TEST_RABBITMQ_URL must be set in CI');

function succeeded(): PaymentSucceeded {
  return {
    type: 'PaymentSucceeded',
    eventId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    checkoutId: crypto.randomUUID(),
    paymentId: crypto.randomUUID(),
    amountCents: 900,
    currency: 'SGD',
  };
}

const quietLog = { info: () => {}, warn: () => {}, error: () => {} };

// What the store says for a payment that needed no changes.
const paidNothing: MarkPaidResult = { outcome: 'paid', moved: [], refunded: [] };

async function eventually(check: () => boolean, ms = 3_000) {
  for (let waited = 0; waited < ms; waited += 20) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Timed out waiting');
}

describe.skipIf(!url)('payment consumer (real broker)', () => {
  let admin: Connection;
  let publisher: Publisher;
  // Each test gets its own queue, so a running order-service (which listens
  // on the real one) never takes these messages.
  let queue: string;
  let consumer: PaymentConsumer | undefined;

  beforeAll(() => {
    admin = new Connection(url!);
    publisher = admin.createPublisher({
      confirm: true,
      exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
    });
  });

  afterEach(async () => {
    await consumer?.close();
    consumer = undefined;
    await admin.queueDelete({ queue });
  });

  afterAll(async () => {
    await publisher?.close();
    await admin?.close();
  });

  function start(markCheckoutPaid: OrderStore['markCheckoutPaid']) {
    consumer = createPaymentConsumer(
      url!,
      {
        store: { markCheckoutPaid, markRefunded: async () => false },
        events: { publish: async () => {} },
        log: quietLog,
        retryDelayMs: 0,
      },
      queue,
    );
    return consumer.ready;
  }

  const send = (event: PaymentSucceeded | PaymentFailed) =>
    publisher.send({ exchange: EVENTS_EXCHANGE, routingKey: event.type, durable: true }, event);

  it('hands PaymentSucceeded to the store, and ignores PaymentFailed', async () => {
    queue = `test.payments.${crypto.randomUUID()}`;
    const markCheckoutPaid = vi.fn(async () => paidNothing);
    await start(markCheckoutPaid);
    const paid = succeeded();
    const declined: PaymentFailed = {
      ...succeeded(),
      type: 'PaymentFailed',
      reason: 'Card declined',
    };

    await send(declined);
    await send(paid);

    await eventually(() => markCheckoutPaid.mock.calls.length > 0);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(markCheckoutPaid.mock.calls).toEqual([[paid.checkoutId]]);
  });

  it('keeps payments sent while order-service is stopped, and handles them when it is back', async () => {
    queue = `test.payments.${crypto.randomUUID()}`;
    await start(vi.fn(async () => paidNothing));
    await consumer!.close();
    consumer = undefined;

    // order-service is "down": the durable queue holds the event.
    const paid = succeeded();
    await send(paid);

    const markCheckoutPaid = vi.fn(async () => paidNothing);
    await start(markCheckoutPaid);

    await eventually(() => markCheckoutPaid.mock.calls.length > 0);
    expect(markCheckoutPaid).toHaveBeenCalledWith(paid.checkoutId);
  });

  it('tries again when saving fails, until it works', async () => {
    queue = `test.payments.${crypto.randomUUID()}`;
    const markCheckoutPaid = vi
      .fn<OrderStore['markCheckoutPaid']>()
      .mockRejectedValueOnce(new Error('database is restarting'))
      .mockResolvedValue(paidNothing);
    await start(markCheckoutPaid);

    await send(succeeded());

    await eventually(() => markCheckoutPaid.mock.calls.length >= 2);
    await new Promise((resolve) => setTimeout(resolve, 200));
    // Acknowledged on the second try, so not handed out a third time.
    expect(markCheckoutPaid).toHaveBeenCalledTimes(2);
  });
});
