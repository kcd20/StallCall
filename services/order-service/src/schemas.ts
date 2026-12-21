import { DishSchema, OrderStatusSchema, StallDetailSchema } from '@stallcall/shared';
import { z } from 'zod';

// Each schema is used three ways: Fastify validates requests and responses
// with it, Swagger turns it into API docs, and z.infer turns it into a
// TypeScript type.
//
// The request and response bodies are the shared contract in
// @stallcall/shared, so the apps' types come from the same definition. Only
// URL params, query strings and what this service reads from others are
// defined here.
export {
  CheckoutSchema,
  CreateCheckoutBodySchema,
  ErrorSchema,
  HealthSchema,
  MAX_STALLS_PER_CHECKOUT,
  OrderListSchema,
  OrderSchema,
  OrderQueueSchema,
  OrderStatusSchema,
  QueueListSchema,
  UpdateStatusBodySchema,
  type Checkout,
  type CreateCheckoutBody,
  type Order,
  type OrderStatus,
} from '@stallcall/shared';

// --- URL params and query strings ---

export const StallOrdersParamsSchema = z.object({
  stallId: z.uuid().describe('Stall id (from menu-service)'),
});

export const StallOrdersQuerySchema = z.object({
  status: OrderStatusSchema.optional().describe(
    'Only orders with this status, instead of the active ones',
  ),
});

export const OrderParamsSchema = z.object({
  id: z.uuid().describe('Order id'),
});

export const CheckoutParamsSchema = z.object({
  id: z.uuid().describe('Checkout id'),
});

// --- What this service reads from others ---

// The parts of menu-service's GET /stalls/:id that order-service needs. Picked
// from the shared schema, so a renamed field breaks the build here too; other
// fields are ignored, so menu-service can add some freely.
export const MenuServiceStallSchema = StallDetailSchema.pick({
  id: true,
  name: true,
  isOpen: true,
}).extend({
  // Missing (a menu-service from before pausing existed): not paused.
  pausedUntil: StallDetailSchema.shape.pausedUntil.default(null),
  dishes: z.array(DishSchema.pick({ id: true, name: true, priceCents: true, isAvailable: true })),
});
export type MenuServiceStall = z.infer<typeof MenuServiceStallSchema>;
