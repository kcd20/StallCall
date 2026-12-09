import { CheckoutSchema, OrderSchema } from '@stallcall/shared';
import { z } from 'zod';

// Each schema is used three ways: Fastify validates requests and responses
// with it, Swagger turns it into API docs, and z.infer turns it into a
// TypeScript type.
//
// The request and response bodies are the shared contract in
// @stallcall/shared, so the apps' types come from the same definition. Only
// URL params and what this service reads from others are defined here.
export {
  CreatePaymentBodySchema,
  ErrorSchema,
  HealthSchema,
  MockResultBodySchema,
  PaymentSchema,
  PaymentStatusSchema,
  type Payment,
  type PaymentStatus,
} from '@stallcall/shared';

export const PaymentParamsSchema = z.object({
  id: z.uuid().describe('Payment id'),
});

// The reason a declined mock payment gives, shown to the customer.
export const MOCK_DECLINE_REASON = 'Card declined';

// The reason a payment finished after its checkout's deadline fails with.
export const EXPIRED_REASON = 'Checkout expired';

// The parts of order-service's GET /checkouts/:id that payment-service needs.
// Picked from the shared schema, so a renamed field breaks the build here too.
export const OrderServiceCheckoutSchema = CheckoutSchema.pick({ id: true, expiresAt: true }).extend(
  {
    // Nothing to pay for a free or empty checkout.
    totalCents: CheckoutSchema.shape.totalCents.positive(),
    orders: z.array(OrderSchema.pick({ status: true })).min(1),
  },
);
export type OrderServiceCheckout = z.infer<typeof OrderServiceCheckoutSchema>;
