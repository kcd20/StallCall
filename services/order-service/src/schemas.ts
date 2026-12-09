import { ORDER_STATUSES } from '@stallcall/shared';
import { z } from 'zod';

// Each schema is used three ways: Fastify validates requests and responses
// with it, Swagger turns it into API docs, and z.infer turns it into a
// TypeScript type.

export const OrderStatusSchema = z.enum(ORDER_STATUSES);

// --- Request bodies ---

// One line of an order, as sent by the client.
const OrderItemInputSchema = z.object({
  dishId: z.uuid(),
  // No name or price: order-service looks both up in menu-service, so a client
  // can't set its own prices (see menu-check.ts). Extra fields are ignored.
  quantity: z.int().min(1).max(20),
  notes: z.string().trim().max(200).default('').describe('e.g. "no chilli"'),
});

const CustomerNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(50)
  .describe('Called out when the order is ready');

const OrderItemsInputSchema = z.array(OrderItemInputSchema).min(1).max(20);

// A stall can only appear once: its dishes all go in one order.
export const MAX_STALLS_PER_CHECKOUT = 10;

export const CreateCheckoutBodySchema = z.object({
  customerName: CustomerNameSchema,
  orders: z
    .array(z.object({ stallId: z.uuid(), items: OrderItemsInputSchema }))
    .min(1)
    .max(MAX_STALLS_PER_CHECKOUT)
    .refine((orders) => new Set(orders.map((o) => o.stallId)).size === orders.length, {
      message: 'Each stall may appear only once; put all its dishes in one order',
    })
    .describe('One entry per stall'),
});

export const UpdateStatusBodySchema = z.object({
  status: OrderStatusSchema.describe('The status to move to; must be allowed from the current one'),
});

// --- URL params and query strings ---

export const StallOrdersParamsSchema = z.object({
  stallId: z.uuid().describe('Stall id (from menu-service)'),
});

export const StallOrdersQuerySchema = z.object({
  status: OrderStatusSchema.optional().describe('Only orders with this status'),
});

// --- Responses ---

export const OrderItemSchema = z.object({
  id: z.uuid(),
  dishId: z.uuid(),
  dishName: z.string(),
  unitPriceCents: z.int(),
  quantity: z.int(),
  notes: z.string(),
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
  updatedAt: z.iso.datetime().describe('UTC'),
  items: z.array(OrderItemSchema),
});

export const OrderListSchema = z.object({
  orders: z.array(OrderSchema),
});

export const OrderParamsSchema = z.object({
  id: z.uuid().describe('Order id'),
});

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

export const CheckoutParamsSchema = z.object({
  id: z.uuid().describe('Checkout id'),
});

// Same shape as Fastify's built-in errors, so clients see one error format.
export const ErrorSchema = z.object({
  statusCode: z.int(),
  error: z.string(),
  message: z.string(),
});

export const HealthSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
});

// z.output: the shape after defaults (notes: '') are filled in.
export type CreateCheckoutBody = z.output<typeof CreateCheckoutBodySchema>;
export type Checkout = z.infer<typeof CheckoutSchema>;
export type Order = z.infer<typeof OrderSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

// What order-service needs from menu-service's GET /stalls/:id.
export const MenuServiceStallSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  isOpen: z.boolean(),
  dishes: z.array(
    z.object({
      id: z.uuid(),
      name: z.string(),
      priceCents: z.int().nonnegative(),
      isAvailable: z.boolean(),
    }),
  ),
});
export type MenuServiceStall = z.infer<typeof MenuServiceStallSchema>;
