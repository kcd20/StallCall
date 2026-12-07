import { ORDER_STATUSES } from '@stallcall/shared';
import { z } from 'zod';

// Each schema is used three ways: Fastify validates requests and responses
// with it, Swagger turns it into API docs, and z.infer turns it into a
// TypeScript type.

export const OrderStatusSchema = z.enum(ORDER_STATUSES);

// --- Request bodies ---

export const CreateOrderBodySchema = z.object({
  stallId: z.uuid(),
  customerName: z.string().trim().min(1).max(50).describe('Called out when the order is ready'),
  items: z
    .array(
      z.object({
        dishId: z.uuid(),
        // TODO(menu-check): dishName and unitPriceCents are taken from the
        // client for now. Later, look them up in menu-service so a client can't
        // set its own prices. (No calls between services yet.)
        dishName: z.string().trim().min(1).max(100),
        unitPriceCents: z.int().positive().max(100_000).describe('SGD in integer cents'),
        quantity: z.int().min(1).max(20),
        notes: z.string().trim().max(200).default('').describe('e.g. "no chilli"'),
      }),
    )
    .min(1)
    .max(20),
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
export type CreateOrderBody = z.output<typeof CreateOrderBodySchema>;
export type Order = z.infer<typeof OrderSchema>;
export type OrderStatus = z.infer<typeof OrderStatusSchema>;
