import { EVENTS_EXCHANGE, PaymentSucceededSchema } from '@stallcall/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Connection, ConsumerStatus } from 'rabbitmq-client';
import { announce, orderStatusChanged, type EventPublisher } from './events.js';
import type { OrderStore } from './order-store.js';

// order-service's own queue for payment events. Durable and named (unlike
// notification-service's throwaway queues), so events published while
// order-service is down or restarting wait here until it is back. If several
// copies of order-service run, they share it and each event goes to one.
export const PAYMENTS_QUEUE = 'order-service.payments';

type Log = Pick<FastifyBaseLogger, 'info' | 'warn' | 'error'>;

export interface PaymentHandlerDeps {
  store: Pick<OrderStore, 'markCheckoutPaid'>;
  events: EventPublisher;
  log: Log;
  // The outbox relay: told when a refund request was just saved, so it goes
  // out now rather than on the relay's next round.
  outbox?: { nudge(): void };
  // How long to hold a message we couldn't save before handing it back, so a
  // database outage doesn't turn into a tight retry loop.
  retryDelayMs?: number;
}

// Handles one PaymentSucceeded message: the checkout is paid, so its orders go
// to the stalls. The answer tells RabbitMQ what to do with the message.
// (PaymentFailed needs nothing here: the orders stay unpaid and the customer
// can try again, so order-service doesn't listen for it.)
export async function handlePaymentMessage(
  body: unknown,
  { store, events, log, outbox, retryDelayMs = 1_000 }: PaymentHandlerDeps,
): Promise<ConsumerStatus> {
  const parsed = PaymentSucceededSchema.safeParse(body);
  if (!parsed.success) {
    // Retrying would fail the same way forever.
    log.warn({ issues: parsed.error.issues }, 'Dropped an invalid PaymentSucceeded message');
    return ConsumerStatus.DROP;
  }
  const { checkoutId, paymentId, eventId } = parsed.data;

  let result;
  try {
    result = await store.markCheckoutPaid(checkoutId);
  } catch (err) {
    // e.g. the database is restarting: put the message back and try again.
    log.error({ err, eventId, checkoutId }, 'Could not record a payment; will retry');
    await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    return ConsumerStatus.REQUEUE;
  }

  // Orders the payment arrived too late for: their refunds are in the outbox.
  if (result.outcome !== 'not-found' && result.refunded.length > 0) {
    outbox?.nudge();
    log.warn(
      { eventId, checkoutId, paymentId, orders: result.refunded },
      'Payment arrived for cancelled orders; refunds requested',
    );
  }

  if (result.outcome === 'not-found') {
    log.warn({ eventId, checkoutId, paymentId }, 'Payment for a checkout that does not exist');
  } else if (result.outcome === 'expired') {
    // The payment finished before the deadline, but its event arrived after
    // the grace period (e.g. RabbitMQ was down for a while), and the orders
    // were already cancelled. Refunded above; nothing goes to the stalls.
  } else if (result.moved.length === 0) {
    // Already handled (RabbitMQ delivers at least once), or the orders have
    // since been cancelled (and refunded above).
    log.info({ eventId, checkoutId }, 'Payment needed no further changes');
  } else {
    announce(
      events,
      log,
      result.moved.map((order) => orderStatusChanged(order, 'PENDING_PAYMENT')),
    );
    log.info(
      { eventId, checkoutId, paymentId, orders: result.moved.length },
      'Checkout paid; orders sent to the stalls',
    );
  }
  return ConsumerStatus.ACK;
}

export interface PaymentConsumer {
  // Resolves once the queue is declared, bound and listening.
  ready: Promise<void>;
  close(): Promise<void>;
}

// Listens for PaymentSucceeded on PAYMENTS_QUEUE. Connects in the background
// and reconnects on its own, so the service starts while RabbitMQ is down.
// `queue` is only changed by tests, so they don't take a running server's
// messages.
export function createPaymentConsumer(
  url: string,
  deps: PaymentHandlerDeps,
  queue = PAYMENTS_QUEUE,
): PaymentConsumer {
  const { log } = deps;
  const connection = new Connection({ url, connectionName: 'order-service payments' });
  connection.on('error', (err) => log.error({ err }, 'RabbitMQ connection error (payments)'));

  const consumer = connection.createConsumer(
    {
      queue,
      // Survives a RabbitMQ restart, as do the (durable) messages in it.
      queueOptions: { durable: true },
      // Handle a few at a time; the rest wait in the queue.
      qos: { prefetchCount: 10 },
      exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
      queueBindings: [{ exchange: EVENTS_EXCHANGE, routingKey: 'PaymentSucceeded' }],
    },
    // Acknowledged only after the change is saved: if order-service stops
    // mid-way, RabbitMQ hands the message out again.
    (msg) => handlePaymentMessage(msg.body, deps),
  );
  consumer.on('error', (err) => log.error({ err }, 'RabbitMQ consumer error (payments)'));
  // Also after every reconnect. The CI end-to-end job waits for this line.
  consumer.on('ready', () => log.info({ queue }, 'Listening for payments'));
  const ready = new Promise<void>((resolve) => consumer.once('ready', () => resolve()));

  return {
    ready,
    async close() {
      await consumer.close();
      await connection.close();
    },
  };
}
