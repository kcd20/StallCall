import {
  EVENTS_EXCHANGE,
  OrderStatusChangedSchema,
  type OrderStatus,
  type OrderStatusChanged,
} from '@stallcall/shared';
import type { FastifyBaseLogger } from 'fastify';
import { Connection } from 'rabbitmq-client';
import type { Order } from './schemas.js';

// Sends events to other services. Routes depend on this interface, so tests
// can pass a fake that records what was published.
export interface EventPublisher {
  publish(event: OrderStatusChanged): Promise<void>;
}

// The event for an order that was just placed (previousStatus null) or that
// just moved from `previousStatus` to its current status.
export function orderStatusChanged(
  order: Order,
  previousStatus: OrderStatus | null,
): OrderStatusChanged {
  return {
    type: 'OrderStatusChanged',
    eventId: crypto.randomUUID(),
    // When the database saved the change, not when we got round to sending it.
    occurredAt: order.updatedAt,
    orderId: order.id,
    stallId: order.stallId,
    checkoutId: order.checkoutId,
    previousStatus,
    newStatus: order.status,
  };
}

// Tells other services about saved changes, without making anyone wait for
// RabbitMQ. Best effort: if a publish fails it is logged and the change stays
// saved; the apps' polling still picks it up. (Payments, which must not be
// lost, go through payment-service's outbox instead.)
export function announce(
  events: EventPublisher,
  log: Pick<FastifyBaseLogger, 'error'>,
  changes: OrderStatusChanged[],
): void {
  for (const event of changes) {
    events.publish(event).catch((err: unknown) => {
      log.error({ err, eventId: event.eventId, orderId: event.orderId }, 'Failed to publish event');
    });
  }
}

export interface RabbitPublisher extends EventPublisher {
  close(): Promise<void>;
}

// Publishes to the shared topic exchange, with the event type as the routing
// key. The connection is opened in the background and reopened if it drops,
// so the service starts (and keeps serving orders) while RabbitMQ is down.
export function createRabbitPublisher(
  url: string,
  onConnectionError: (err: unknown) => void,
): RabbitPublisher {
  const connection = new Connection({ url, connectionName: 'order-service' });
  connection.on('error', onConnectionError);

  const publisher = connection.createPublisher({
    // Wait for RabbitMQ to confirm it has the message, so a failed publish
    // rejects instead of vanishing.
    confirm: true,
    // Declared on first use and after every reconnect; same settings as any
    // other service that declares it.
    exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
  });

  return {
    async publish(event) {
      // Check our own output against the shared contract before sending it.
      const body = OrderStatusChangedSchema.parse(event);
      await publisher.send(
        // durable: RabbitMQ writes the message to disk, so it survives a restart.
        { exchange: EVENTS_EXCHANGE, routingKey: body.type, durable: true },
        body,
      );
    },

    async close() {
      await publisher.close();
      await connection.close();
    },
  };
}
