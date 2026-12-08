import { EVENTS_EXCHANGE } from '@stallcall/shared';
import { Connection, type AsyncMessage } from 'rabbitmq-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRabbitPublisher, type PaymentEvent, type RabbitPublisher } from './events.js';

// Runs the real publisher against a real RabbitMQ and checks what arrives on
// the shared exchange.
const url = process.env.TEST_RABBITMQ_URL;
// Skipping silently in CI would hide that these tests never ran.
if (!url && process.env.CI) throw new Error('TEST_RABBITMQ_URL must be set in CI');

function succeeded(): PaymentEvent {
  return {
    type: 'PaymentSucceeded',
    eventId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    checkoutId: crypto.randomUUID(),
    paymentId: crypto.randomUUID(),
    amountCents: 2050,
    currency: 'SGD',
  };
}

describe.skipIf(!url)('RabbitMQ publisher (real broker)', () => {
  let listener: Connection;
  let publisher: RabbitPublisher;
  const received: AsyncMessage[] = [];
  let stopListening: () => Promise<void>;

  beforeAll(async () => {
    // A stand-in for order-service: a throwaway queue bound to both payment events.
    listener = new Connection(url!);
    const consumer = listener.createConsumer(
      {
        queue: '',
        queueOptions: { exclusive: true },
        exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
        queueBindings: [
          { exchange: EVENTS_EXCHANGE, routingKey: 'PaymentSucceeded' },
          { exchange: EVENTS_EXCHANGE, routingKey: 'PaymentFailed' },
        ],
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
      const msg = received.find((m) => (m.body as PaymentEvent).eventId === eventId);
      if (msg) return msg;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error(`Event ${eventId} never arrived`);
  }

  it('delivers the event as durable JSON, routed by its type', async () => {
    const sent = succeeded();

    await publisher.publish(sent);

    const msg = await arrival(sent.eventId);
    expect(msg.body).toEqual(sent);
    expect(msg.exchange).toBe(EVENTS_EXCHANGE);
    expect(msg.routingKey).toBe('PaymentSucceeded');
    expect(msg.contentType).toBe('application/json');
    // Kept on disk by RabbitMQ, so it survives a broker restart.
    expect(msg.durable).toBe(true);
  });

  it('routes a declined payment as PaymentFailed', async () => {
    const sent: PaymentEvent = { ...succeeded(), type: 'PaymentFailed', reason: 'Card declined' };

    await publisher.publish(sent);

    expect((await arrival(sent.eventId)).routingKey).toBe('PaymentFailed');
  });

  it('refuses to send an event that breaks the shared contract', async () => {
    const broken = { ...succeeded(), amountCents: -5 };

    await expect(publisher.publish(broken)).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(received.some((m) => (m.body as PaymentEvent).eventId === broken.eventId)).toBe(false);
  });
});
