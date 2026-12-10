import { z } from 'zod';
import { OrderStatusSchema } from '../order.js';

// order-service's API: what clients send, and what it answers.

// --- Requests ---

// One line of an order, as a client sends it.
const OrderItemInputSchema = z.object({
  dishId: z.uuid(),
  // No name or price: order-service looks both up in menu-service, so a client
  // can't set its own prices. Extra fields are ignored.
  quantity: z.int().min(1).max(20),
  notes: z.string().trim().max(200).default('').describe('e.g. "no chilli"'),
});

const CustomerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .describe('Called out when the order is ready');

// A stall can only appear once in a checkout: its dishes all go in one order.
export const MAX_STALLS_PER_CHECKOUT = 10;

// POST /checkouts
export const CreateCheckoutBodySchema = z.object({
  customerName: CustomerNameSchema,
  orders: z
    .array(z.object({ stallId: z.uuid(), items: z.array(OrderItemInputSchema).min(1).max(20) }))
    .min(1)
    .max(MAX_STALLS_PER_CHECKOUT)
    .refine((orders) => new Set(orders.map((o) => o.stallId)).size === orders.length, {
      message: 'Each stall may appear only once; put all its dishes in one order',
    })
    .describe('One entry per stall'),
});

// PATCH /orders/:id/status
export const UpdateStatusBodySchema = z.object({
  status: OrderStatusSchema.describe('The status to move to; must be allowed from the current one'),
});

// --- Responses ---

export const OrderItemSchema = z.object({
  id: z.uuid(),
  dishId: z.uuid(),
  dishName: z.string(),
  unitPriceCents: z.int(),
  quantity: z.int(),
  notes: z.string().describe('e.g. "no chilli"; empty when none'),
});

// Money going back for an order that was paid for, then cancelled.
export const OrderRefundSchema = z.object({
  status: z.enum(['PENDING', 'REFUNDED']).describe('PENDING until the payment provider confirms'),
  amountCents: z.int().describe("The order's whole total, SGD in integer cents"),
  refundedAt: z.iso.datetime().nullable().describe('UTC; null while PENDING'),
});

export const OrderSchema = z.object({
  id: z.uuid(),
  checkoutId: z.uuid().nullable().describe('The checkout it was placed in; null if placed alone'),
  orderNumber: z.string().describe('Short label, e.g. "A042"; not unique forever'),
  stallId: z.uuid(),
  customerName: z.string(),
  status: OrderStatusSchema,
  totalCents: z.int().describe('SGD in integer cents, calculated by the server'),
  createdAt: z.iso.datetime().describe('UTC'),
  updatedAt: z.iso.datetime().describe('UTC; the last status change'),
  items: z.array(OrderItemSchema),
  refund: OrderRefundSchema.nullable().describe('null unless a paid order was cancelled'),
});

export const OrderListSchema = z.object({
  orders: z.array(OrderSchema),
});

// Several stalls' orders, placed and paid for together.
export const CheckoutSchema = z.object({
  id: z.uuid(),
  totalCents: z.int().describe('What the customer pays: the sum of its orders, in cents'),
  createdAt: z.iso.datetime().describe('UTC'),
  expiresAt: z.iso.datetime().describe('Pay by this time (UTC), or the orders are cancelled'),
  expiredAt: z.iso
    .datetime()
    .nullable()
    .describe('When its unpaid orders were cancelled for not being paid in time; else null'),
  orders: z.array(OrderSchema).describe('One order per stall'),
});

// What a client sends to POST /checkouts (notes may be left out)...
export type NewCheckout = z.input<typeof CreateCheckoutBodySchema>;
// ...and what order-service works with once defaults are filled in.
export type CreateCheckoutBody = z.output<typeof CreateCheckoutBodySchema>;
export type OrderItem = z.infer<typeof OrderItemSchema>;
export type OrderRefund = z.infer<typeof OrderRefundSchema>;
export type Order = z.infer<typeof OrderSchema>;
export type Checkout = z.infer<typeof CheckoutSchema>;
