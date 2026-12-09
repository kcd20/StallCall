import { z } from 'zod';

// payment-service's API: what clients send, and what it answers.

export const PaymentStatusSchema = z.enum(['PENDING', 'SUCCEEDED', 'FAILED']);

// One attempt to pay for a checkout. A declined one is FAILED; paying again
// starts a new attempt.
export const PaymentSchema = z.object({
  id: z.uuid(),
  checkoutId: z.uuid(),
  provider: z.string().describe('Which payment provider handles it, e.g. "mock"'),
  amountCents: z.int().positive().describe("The checkout's total, SGD in integer cents"),
  currency: z.literal('SGD'),
  status: PaymentStatusSchema,
  failureReason: z
    .string()
    .nullable()
    .describe('Why it failed, e.g. "Card declined" or "Checkout expired"'),
  expiresAt: z.iso
    .datetime()
    .describe("Finish by this time (the checkout's pay-by time), or it fails"),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

// POST /payments. Only the checkout: the amount always comes from
// order-service, never from the browser.
export const CreatePaymentBodySchema = z.object({
  checkoutId: z.uuid().describe('The checkout to pay for'),
});

// POST /payments/:id/mock-result. The mock provider's stand-in for a card
// form: the customer picks the outcome.
export const MockResultBodySchema = z.object({
  outcome: z.enum(['pay', 'decline']).describe('"pay" succeeds; "decline" fails as a card would'),
});

export type Payment = z.infer<typeof PaymentSchema>;
export type PaymentStatus = z.infer<typeof PaymentStatusSchema>;
export type MockOutcome = z.infer<typeof MockResultBodySchema>['outcome'];
