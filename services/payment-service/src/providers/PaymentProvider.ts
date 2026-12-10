import type { PaymentFailed, PaymentSucceeded } from '@stallcall/shared';

export type PaymentProviderName = 'mock' | 'stripe';

export interface CreatePaymentInput {
  /** The checkout being paid for: one payment covers every stall's order in it. */
  checkoutId: string;
  amountCents: number;
  currency: 'SGD';
}

export interface CreatePaymentResult {
  paymentId: string;
  status: 'pending' | 'succeeded' | 'failed';
  /** Provider-specific token the client uses to complete payment (e.g. Stripe client secret). */
  clientSecret?: string;
}

export interface RefundInput {
  /** The provider's id for the payment being refunded. */
  providerPaymentId: string;
  /** How much of it goes back: one order's total, never more than was paid. */
  amountCents: number;
  currency: 'SGD';
  /**
   * The same for every attempt at the same refund, so the provider makes it
   * only once however often it's asked (e.g. after a crash mid-way).
   */
  idempotencyKey: string;
}

export interface RefundResult {
  /** The provider's own id for the refund. */
  refundId: string;
}

export interface WebhookRequest {
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
}

export type PaymentResultEvent = PaymentSucceeded | PaymentFailed;

export interface PaymentProvider {
  readonly name: PaymentProviderName;
  createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult>;
  /** Gives money back from a payment. Rejects if the provider couldn't do it. */
  refund(input: RefundInput): Promise<RefundResult>;
  /** Verifies and translates a provider webhook into a domain event, or null if irrelevant. */
  handleWebhook(req: WebhookRequest): Promise<PaymentResultEvent | null>;
}
