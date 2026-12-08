import { EVENTS_EXCHANGE, type OrderStatusChanged } from '@stallcall/shared';
import { Connection, type AsyncMessage } from 'rabbitmq-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRabbitPublisher, type RabbitPublisher } from './events.js';

// Runs the real publisher against a real RabbitMQ and checks what arrives on
// the shared exchange: the half of the event flow that order-service owns.
// notification-service has the other half (consumer.rabbit.test.ts).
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
    previousStatus: null,
    newStatus: 'PENDING_PAYMENT',
    ...overrides,
  };
}

describe.skipIf(!url)('RabbitMQ publisher (real broker)', () => {
  let listener: Connection;
  let publisher: RabbitPublisher;
  const received: AsyncMessage[] = [];
  let stopListening: () => Promise<void>;

  beforeAll(async () => {
    // A stand-in for notification-service: a throwaway queue bound the same way.
    listener = new Connection(url!);
    const consumer = listener.createConsumer(
      {
        queue: '',
        queueOptions: { exclusive: true },
        exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
        queueBindings: [{ exchange: EVENTS_EXCHANGE, routingKey: 'OrderStatusChanged' }],
      },
      (msg) => {
        received.push(msg);
      },
    );
    await new Promise<void>((resolve) => consumer.once('ready', () => resolve()));
    stopListening = () => consumer.close();

    publisher = createRabbitPublisher(url!, (err) => {
      throw err;
    });
  });

  afterAll(async () => {
    await publisher?.close();
    await stopListening?.();
    await listener?.close();
  });

  // The listener gets other tests' events too (and any from a running dev
  // server), so look for this test's own event by id.
  async function arrival(eventId: string): Promise<AsyncMessage> {
    for (let i = 0; i < 100; i++) {
      const msg = received.find((m) => (m.body as OrderStatusChanged).eventId === eventId);
      if (msg) return msg;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Event ${eventId} never arrived`);
  }

  it('delivers the event as durable JSON, routed by its type', async () => {
    const sent = event({ checkoutId: crypto.randomUUID() });

    await publisher.publish(sent);

    const msg = await arrival(sent.eventId);
    expect(msg.body).toEqual(sent);
    expect(msg.exchange).toBe(EVENTS_EXCHANGE);
    expect(msg.routingKey).toBe('OrderStatusChanged');
    expect(msg.contentType).toBe('application/json');
    // Kept on disk by RabbitMQ, so it survives a broker restart.
    expect(msg.durable).toBe(true);
  });

  it('refuses to send an event that breaks the shared contract', async () => {
    const broken = { ...event(), newStatus: 'EATEN' } as unknown as OrderStatusChanged;

    await expect(publisher.publish(broken)).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(received.some((m) => (m.body as OrderStatusChanged).eventId === broken.eventId)).toBe(
      false,
    );
  });
});
