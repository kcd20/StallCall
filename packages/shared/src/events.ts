import { z } from 'zod';
import { OrderStatusSchema } from './order.js';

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

// order-service owes the customer their money back for one order: it was
// paid for, then cancelled (by the stall, or because the payment arrived after
// the checkout had expired). payment-service refunds it. One refund per order,
// so orderId doubles as the refund's idempotency key.
export const RefundRequestedSchema = BaseEventSchema.extend({
  type: z.literal('RefundRequested'),
  orderId: z.string().min(1),
  // The checkout whose payment is refunded (one payment covers all its orders).
  checkoutId: z.string().min(1),
  // The order's total: only this stall's part of the payment. SGD, integer cents.
  amountCents: z.number().int().positive(),
  currency: z.literal('SGD'),
  // Why, for the records, e.g. "Cancelled by the stall".
  reason: z.string().min(1),
});
export type RefundRequested = z.infer<typeof RefundRequestedSchema>;

// payment-service has refunded one order's money: order-service marks the
// order refunded, and the customer sees it.
export const RefundSucceededSchema = BaseEventSchema.extend({
  type: z.literal('RefundSucceeded'),
  refundId: z.string().min(1),
  orderId: z.string().min(1),
  checkoutId: z.string().min(1),
  // The payment the money came back from.
  paymentId: z.string().min(1),
  amountCents: z.number().int().positive(),
  currency: z.literal('SGD'),
});
export type RefundSucceeded = z.infer<typeof RefundSucceededSchema>;

export const StallCallEventSchema = z.discriminatedUnion('type', [
  OrderStatusChangedSchema,
  PaymentSucceededSchema,
  PaymentFailedSchema,
  RefundRequestedSchema,
  RefundSucceededSchema,
]);
export type StallCallEvent = z.infer<typeof StallCallEventSchema>;
