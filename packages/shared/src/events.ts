import { z } from 'zod';
import { ORDER_STATUSES } from './order.js';

const OrderStatusSchema = z.enum(ORDER_STATUSES);

// Every event has its own id, so consumers can skip duplicates (RabbitMQ
// delivers at least once), and the time the change happened.
const BaseEventSchema = z.object({
  eventId: z.uuid(),
  occurredAt: z.iso.datetime(),
});

// The RabbitMQ topic exchange every service publishes its events to. Each event
// is published with its `type` as the routing key (e.g. "OrderStatusChanged"),
// so a consumer binds its queue to just the types it cares about.
export const EVENTS_EXCHANGE = 'stallcall.events';

// Published when an order is placed (previousStatus null) and on every status
// change after that.
export const OrderStatusChangedSchema = BaseEventSchema.extend({
  type: z.literal('OrderStatusChanged'),
  orderId: z.string().min(1),
  stallId: z.string().min(1),
  // The checkout the order was placed in; null for an order placed on its own.
  checkoutId: z.string().min(1).nullable(),
  previousStatus: OrderStatusSchema.nullable(),
  newStatus: OrderStatusSchema,
});
export type OrderStatusChanged = z.infer<typeof OrderStatusChangedSchema>;

// A customer pays once for a whole checkout (one order per stall), so payment
// events name the checkout. order-service moves all its orders on.
const PaymentEventSchema = BaseEventSchema.extend({
  checkoutId: z.string().min(1),
  paymentId: z.string().min(1),
  // What was charged (or tried): the checkout's total. SGD, integer cents.
  amountCents: z.number().int().positive(),
  currency: z.literal('SGD'),
});

// The customer's payment went through: the checkout's orders can go to the stalls.
export const PaymentSucceededSchema = PaymentEventSchema.extend({
  type: z.literal('PaymentSucceeded'),
});
export type PaymentSucceeded = z.infer<typeof PaymentSucceededSchema>;

// The payment was declined. The orders stay unpaid and the customer may try again.
export const PaymentFailedSchema = PaymentEventSchema.extend({
  type: z.literal('PaymentFailed'),
  // Shown to the customer, e.g. "Card declined".
  reason: z.string().min(1),
});
export type PaymentFailed = z.infer<typeof PaymentFailedSchema>;

export const StallCallEventSchema = z.discriminatedUnion('type', [
  OrderStatusChangedSchema,
  PaymentSucceededSchema,
  PaymentFailedSchema,
]);
export type StallCallEvent = z.infer<typeof StallCallEventSchema>;
