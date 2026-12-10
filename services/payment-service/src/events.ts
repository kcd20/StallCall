import {
  EVENTS_EXCHANGE,
  PaymentFailedSchema,
  PaymentSucceededSchema,
  RefundSucceededSchema,
  type PaymentFailed,
  type PaymentSucceeded,
  type RefundSucceeded,
} from '@stallcall/shared';
import { Connection } from 'rabbitmq-client';
import { z } from 'zod';
import type { Payment } from './schemas.js';

export type PaymentEvent = PaymentSucceeded | PaymentFailed;

// Either payment event, as the shared contract defines it.
export const PaymentEventSchema = z.discriminatedUnion('type', [
  PaymentSucceededSchema,
  PaymentFailedSchema,
]);

// Everything payment-service publishes: payment results and refunds.
export type PaymentServiceEvent = PaymentEvent | RefundSucceeded;
export const PaymentServiceEventSchema = z.discriminatedUnion('type', [
  PaymentSucceededSchema,
  PaymentFailedSchema,
  RefundSucceededSchema,
]);

// The event announcing a finished payment, checked against the shared
// contract before it is saved for sending.
export function paymentEvent(payment: Payment): PaymentEvent {
  const common = {
    eventId: crypto.randomUUID(),
    // When the payment finished, not when the event gets sent.
    occurredAt: payment.updatedAt,
    checkoutId: payment.checkoutId,
    paymentId: payment.id,
    amountCents: payment.amountCents,
    currency: payment.currency,
  };
  switch (payment.status) {
    case 'SUCCEEDED':
      return PaymentSucceededSchema.parse({ ...common, type: 'PaymentSucceeded' });
    case 'FAILED':
      return PaymentFailedSchema.parse({
        ...common,
        type: 'PaymentFailed',
        reason: payment.failureReason,
      });
    case 'PENDING':
      throw new Error('A pending payment has no result to announce yet');
  }
}

// Sends events to other services. The outbox relay depends on this interface,
// so tests can pass a fake that records (or refuses) what is published.
export interface EventPublisher {
  publish(event: PaymentServiceEvent): Promise<void>;
}

export interface RabbitPublisher extends EventPublisher {
  close(): Promise<void>;
}

// Publishes to the shared topic exchange, with the event type as the routing
// key. The connection is opened in the background and reopened if it drops.
// While RabbitMQ is down, publish() rejects after a few seconds and the
// outbox relay tries again later.
export function createRabbitPublisher(
  url: string,
  onConnectionError: (err: unknown) => void,
): RabbitPublisher {
  const connection = new Connection({
    url,
    connectionName: 'payment-service',
    // How long a publish waits for a connection before giving up (default 20s).
    acquireTimeout: 5_000,
  });
  connection.on('error', onConnectionError);

  const publisher = connection.createPublisher({
    // Resolve only once RabbitMQ confirms it has the message, so the relay
    // never marks an event sent that RabbitMQ didn't get.
    confirm: true,
    // Declared on first use and after every reconnect; same settings as any
    // other service that declares it.
    exchanges: [{ exchange: EVENTS_EXCHANGE, type: 'topic', durable: true }],
  });

  return {
    async publish(event) {
      // Check our own output against the shared contract before sending it.
      const body = PaymentServiceEventSchema.parse(event);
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
