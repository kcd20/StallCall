import { randomUUID } from 'node:crypto';
import type {
  CreatePaymentResult,
  PaymentProvider,
  PaymentResultEvent,
  RefundInput,
  RefundResult,
} from './PaymentProvider.js';

/** Stub provider for local dev and tests. No real money moves. */
export class MockPaymentProvider implements PaymentProvider {
  readonly name = 'mock' as const;

  async createPayment(): Promise<CreatePaymentResult> {
    return { paymentId: `mock_${randomUUID()}`, status: 'pending' };
  }

  // Always succeeds at once. The id comes from the idempotency key, so asking
  // again for the same refund gives the same answer, as a real provider would.
  async refund({ idempotencyKey }: RefundInput): Promise<RefundResult> {
    return { refundId: `mock_refund_${idempotencyKey}` };
  }

  async handleWebhook(): Promise<PaymentResultEvent | null> {
    return null;
  }
}
