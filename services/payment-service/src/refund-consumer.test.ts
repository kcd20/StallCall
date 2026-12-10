import type { RefundRequested } from '@stallcall/shared';
import { ConsumerStatus } from 'rabbitmq-client';
import { describe, expect, it, vi } from 'vitest';
import { handleRefundMessage } from './refund-consumer.js';
import type { Refund, RefundStore, StartRefundResult } from './refund-store.js';

const request: RefundRequested = {
  type: 'RefundRequested',
  eventId: '6f1c2a4e-0000-4000-8000-0000000000e1',
  occurredAt: '2026-12-10T04:00:00.000Z',
  orderId: 'order-1',
  checkoutId: '22222222-2222-4222-8222-222222222222',
  amountCents: 650,
  currency: 'SGD',
  reason: 'Cancelled by the stall',
};

const pendingRefund: Refund = {
  id: 'refund-1',
  paymentId: 'payment-1',
  orderId: 'order-1',
  checkoutId: request.checkoutId,
  amountCents: 650,
  status: 'PENDING',
  providerPaymentId: 'mock_payment_1',
};

// A refund store that answers `start` with `started`, and a provider that
// refunds (or throws `providerError`).
function setup(started: StartRefundResult | Error, providerError?: Error) {
  const refunds = {
    start: vi.fn<RefundStore['start']>(async () => {
      if (started instanceof Error) throw started;
      return started;
    }),
    complete: vi.fn<RefundStore['complete']>(async () => ({
      ...pendingRefund,
      status: 'SUCCEEDED',
    })),
  };
  const provider = {
    refund: vi.fn(async () => {
      if (providerError) throw providerError;
      return { refundId: 'mock_refund_refund-1' };
    }),
  };
  const outbox = { nudge: vi.fn() };
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const handle = (body: unknown) =>
    handleRefundMessage(body, { refunds, provider, log, outbox, retryDelayMs: 0 });
  return { handle, refunds, provider, outbox, log };
}

describe('handleRefundMessage', () => {
  it('records the refund, has the provider make it, then records it done', async () => {
    const { handle, refunds, provider, outbox } = setup({
      outcome: 'started',
      refund: pendingRefund,
    });

    expect(await handle(request)).toBe(ConsumerStatus.ACK);

    expect(refunds.start).toHaveBeenCalledWith({
      orderId: 'order-1',
      checkoutId: request.checkoutId,
      amountCents: 650,
      reason: 'Cancelled by the stall',
    });
    expect(provider.refund).toHaveBeenCalledWith({
      providerPaymentId: 'mock_payment_1',
      amountCents: 650,
      currency: 'SGD',
      idempotencyKey: 'refund-1', // the same on every retry
    });
    expect(refunds.complete).toHaveBeenCalledWith('refund-1', 'mock_refund_refund-1');
    expect(outbox.nudge).toHaveBeenCalledOnce();
  });

  it('does nothing more for a refund that is already done', async () => {
    const { handle, provider, refunds } = setup({
      outcome: 'started',
      refund: { ...pendingRefund, status: 'SUCCEEDED' },
    });

    expect(await handle(request)).toBe(ConsumerStatus.ACK);
    expect(provider.refund).not.toHaveBeenCalled();
    expect(refunds.complete).not.toHaveBeenCalled();
  });

  it('hands the message back to try again when the provider fails', async () => {
    const { handle, refunds } = setup(
      { outcome: 'started', refund: pendingRefund },
      new Error('provider timed out'),
    );

    expect(await handle(request)).toBe(ConsumerStatus.REQUEUE);
    expect(refunds.complete).not.toHaveBeenCalled();
  });

  it('hands the message back when the database fails', async () => {
    const { handle, provider } = setup(new Error('database is restarting'));

    expect(await handle(request)).toBe(ConsumerStatus.REQUEUE);
    expect(provider.refund).not.toHaveBeenCalled();
  });

  it('refunds nothing, and says so, when nothing was paid or it would be too much', async () => {
    for (const started of [
      { outcome: 'no-payment' },
      { outcome: 'too-much', paidCents: 2050, alreadyRefundedCents: 1800 },
    ] as const) {
      const { handle, provider, log } = setup(started);

      expect(await handle(request)).toBe(ConsumerStatus.ACK);
      expect(provider.refund).not.toHaveBeenCalled();
      expect(log.error).toHaveBeenCalledOnce();
    }
  });

  it('drops a message that breaks the contract, without touching anything', async () => {
    const { handle, refunds } = setup({ outcome: 'started', refund: pendingRefund });

    expect(await handle({ ...request, amountCents: -5 })).toBe(ConsumerStatus.DROP);
    expect(refunds.start).not.toHaveBeenCalled();
  });
});
