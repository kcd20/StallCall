import { ORDER_STATUSES } from '@stallcall/shared';
import { z } from 'zod';

// Each schema is used three ways: Fastify validates requests and responses
// with it, Swagger turns it into API docs, and z.infer turns it into a
// TypeScript type.

export const PaymentStatusSchema = z.enum(['PENDING', 'SUCCEEDED', 'FAILED']);

export const PaymentSchema = z.object({
  id: z.uuid(),
  checkoutId: z.uuid(),
  provider: z.string().describe('Which payment provider handles it, e.g. "mock"'),
  amountCents: z.int().positive().describe("The checkout's total, SGD in integer cents"),
  currency: z.literal('SGD'),
  status: PaymentStatusSchema,
  failureReason: z.string().nullable().describe('Why it failed, e.g. "Card declined"'),
  expiresAt: z.iso
    .datetime()
    .describe("Finish by this time (the checkout's pay-by time), or it fails"),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

// Only the checkout: the amount always comes from order-service, never from
// the browser.
export const CreatePaymentBodySchema = z.object({
  checkoutId: z.uuid().describe('The checkout to pay for'),
});

export const PaymentParamsSchema = z.object({
  id: z.uuid().describe('Payment id'),
});

// The mock provider's stand-in for a card form: the customer picks the outcome.
export const MockResultBodySchema = z.object({
  outcome: z.enum(['pay', 'decline']).describe('"pay" succeeds; "decline" fails as a card would'),
});

// The reason a declined mock payment gives, shown to the customer.
export const MOCK_DECLINE_REASON = 'Card declined';

// The reason a payment finished after its checkout's deadline fails with.
export const EXPIRED_REASON = 'Checkout expired';

// What payment-service needs from order-service's GET /checkouts/:id.
export const OrderServiceCheckoutSchema = z.object({
  id: z.uuid(),
  totalCents: z.int().positive(),
  // Pay by this time; order-service cancels the orders soon after.
  expiresAt: z.iso.datetime(),
  orders: z.array(z.object({ status: z.enum(ORDER_STATUSES) })).min(1),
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

export type Payment = z.infer<typeof PaymentSchema>;
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;
export type OrderServiceCheckout = z.infer<typeof OrderServiceCheckoutSchema>;
