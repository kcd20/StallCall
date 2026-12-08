import {
  EVENTS_EXCHANGE,
  OrderStatusChangedSchema,
  type OrderStatusChanged,
} from '@stallcall/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Connection, ConsumerStatus } from 'rabbitmq-client';

// Checks one incoming message against the shared contract and hands it on.
// A message that doesn't fit is logged and dropped: retrying it would fail
// the same way forever.
export function handleMessage(
  body: unknown,
  onEvent: (event: OrderStatusChanged) => void,
  log: FastifyBaseLogger,
): ConsumerStatus {
  const parsed = OrderStatusChangedSchema.safeParse(body);
  if (!parsed.success) {
    log.warn({ issues: parsed.error.issues }, 'Dropped an invalid OrderStatusChanged message');
    return ConsumerStatus.DROP;
  }
  onEvent(parsed.data);
  return ConsumerStatus.ACK;
}

export interface EventConsumer {
  // Resolves once the queue is bound and listening (again after a reconnect
  // it simply stays resolved). Useful for tests and logs.
  ready: Promise<void>;
  close(): Promise<void>;
}

// Listens for OrderStatusChanged events. Connects in the background and
// reconnects on its own, so the service starts while RabbitMQ is down.
export function createEventConsumer(
  url: string,
  onEvent: (event: OrderStatusChanged) => void,
  log: FastifyBaseLogger,
): EventConsumer {
  const connection = new Connection({ url, connectionName: 'notification-service' });
  connection.on('error', (err) => log.error({ err }, 'RabbitMQ connection error'));
  connection.on('connection', () => log.info('Connected to RabbitMQ'));

  const consumer = connection.createConsumer(
    {
      // A fresh, server-named queue for this process only (exclusive), removed
      // when it disconnects. Every running copy of the service gets its own,
      // so each one hears every event and can tell its own browsers. Events
      // sent while it is disconnected are missed; the apps' polling covers that.
      queue: '',
      queueOptions: { exclusive: true },
      // Same settings as order-service, which declares it too.
      exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
      queueBindings: [{ exchange: EVENTS_EXCHANGE, routingKey: 'OrderStatusChanged' }],
      // Nudges are cheap and harmless to repeat, so duplicates (at-least-once
      // delivery) need no special handling here.
    },
    (msg) => handleMessage(msg.body, onEvent, log),
  );
  consumer.on('error', (err) => log.error({ err }, 'RabbitMQ consumer error'));
  // Also after every reconnect. The CI end-to-end job waits for this line.
  consumer.on('ready', () => log.info('Listening for order changes'));
  const ready = new Promise<void>((resolve) => consumer.once('ready', () => resolve()));

  return {
    ready,
    async close() {
      await consumer.close();
      await connection.close();
    },
  };
}
