import { EVENTS_EXCHANGE, RefundRequestedSchema } from '@stallcall/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Connection, ConsumerStatus } from 'rabbitmq-client';
import type { PaymentProvider } from './providers/index.js';
import type { RefundStore } from './refund-store.js';

// payment-service's own queue for refund requests. Durable and named, so
// requests published while payment-service is down or asleep wait here.
export const REFUNDS_QUEUE = 'payment-service.refunds';

type Log = Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;

export interface RefundHandlerDeps {
  refunds: RefundStore;
  provider: Pick<PaymentProvider, 'refund'>;
  log: Log;
  // The outbox relay: told when a RefundSucceeded was just saved.
  outbox?: { nudge(): void };
  // How long to hold a message we couldn't finish before handing it back, so
  // an outage (database, provider) doesn't turn into a tight retry loop.
  retryDelayMs?: number;
}

// Handles one RefundRequested message: records the refund, has the provider
// make it, then records that it's done (with its RefundSucceeded event, in the
// same transaction). The answer tells RabbitMQ what to do with the message.
//
// Safe to repeat at any point: the refund is recorded once per order, the
// provider is asked with the same idempotency key every time, and only the
// first completion counts.
export async function handleRefundMessage(
  body: unknown,
  { refunds, provider, log, outbox, retryDelayMs = 1_000 }: RefundHandlerDeps,
): Promise<ConsumerStatus> {
  const parsed = RefundRequestedSchema.safeParse(body);
  if (!parsed.success) {
    // Retrying would fail the same way forever.
    log.warn({ issues: parsed.error.issues }, 'Dropped an invalid RefundRequested message');
    return ConsumerStatus.DROP;
  }
  const { eventId, orderId, checkoutId, amountCents, reason } = parsed.data;

  const retryLater = async (err: unknown, what: string) => {
    log.error({ err, eventId, orderId }, `${what}; will retry`);
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    return ConsumerStatus.REQUEUE;
  };

  let started;
  try {
    started = await refunds.start({ orderId, checkoutId, amountCents, reason });
  } catch (err) {
    return retryLater(err, 'Could not record a refund');
  }

  if (started.outcome === 'no-payment') {
    // order-service only asks for refunds of paid orders: this needs a person.
    log.error({ eventId, orderId, checkoutId }, 'Refund requested, but nothing was paid');
    return ConsumerStatus.ACK;
  }
  if (started.outcome === 'too-much') {
    log.error(
      { eventId, orderId, checkoutId, amountCents, ...started },
      'Refund would give back more than was paid; not refunded',
    );
    return ConsumerStatus.ACK;
  }

  const { refund } = started;
  if (refund.status !== 'PENDING') {
    log.info({ eventId, orderId, status: refund.status }, 'Refund already handled');
    return ConsumerStatus.ACK;
  }

  let providerRefundId;
  try {
    ({ refundId: providerRefundId } = await provider.refund({
      providerPaymentId: refund.providerPaymentId,
      amountCents: refund.amountCents,
      currency: 'SGD',
      // The refund's own id: the same on every retry, so it's made only once.
      idempotencyKey: refund.id,
    }));
  } catch (err) {
    return retryLater(err, 'The payment provider could not make a refund');
  }

  try {
    if (await refunds.complete(refund.id, providerRefundId)) {
      outbox?.nudge();
      log.info({ eventId, orderId, amountCents: refund.amountCents }, 'Refunded');
    }
  } catch (err) {
    // The provider has refunded; asking again with the same key is safe.
    return retryLater(err, 'Could not record a finished refund');
  }
  return ConsumerStatus.ACK;
}

export interface RefundConsumer {
  // Resolves once the queue is declared, bound and listening.
  ready: Promise<void>;
  close(): Promise<void>;
}

// Listens for RefundRequested on REFUNDS_QUEUE. Connects in the background
// and reconnects on its own. `queue` is only changed by tests.
export function createRefundConsumer(
  url: string,
  deps: RefundHandlerDeps,
  queue = REFUNDS_QUEUE,
): RefundConsumer {
  const { log } = deps;
  const connection = new Connection({ url, connectionName: 'payment-service refunds' });
  connection.on('error', (err) => log.error({ err }, 'RabbitMQ connection error (refunds)'));

  const consumer = connection.createConsumer(
    {
      queue,
      queueOptions: { durable: true },
      // One at a time: refunds are rare, and this keeps the provider calls simple.
      qos: { prefetchCount: 1 },
      exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
      queueBindings: [{ exchange: EVENTS_EXCHANGE, routingKey: 'RefundRequested' }],
    },
    // Acknowledged only once the refund is recorded as done.
    (msg) => handleRefundMessage(msg.body, deps),
  );
  consumer.on('error', (err) => log.error({ err }, 'RabbitMQ consumer error (refunds)'));
  consumer.on('ready', () => log.info({ queue }, 'Listening for refund requests'));
  const ready = new Promise<void>((resolve) => consumer.once('ready', () => resolve()));

  return {
    ready,
    async close() {
      await consumer.close();
      await connection.close();
    },
  };
}
