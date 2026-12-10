import type { Order, OrderStatus } from '@stallcall/shared';
import { describe, expect, it } from 'vitest';
import {
  checkoutPollInterval,
  isFinal,
  isSettled,
  LIVE_POLL_INTERVAL_MS,
  POLL_INTERVAL_MS,
  pollInterval,
  stepState,
} from './order-progress.ts';

// An order in `status`, with no refund unless given.
const o = (status: OrderStatus, refund: Order['refund'] = null) => ({ status, refund });
const pending = { status: 'PENDING', amountCents: 650, refundedAt: null } as const;
const refunded = {
  status: 'REFUNDED',
  amountCents: 650,
  refundedAt: '2026-12-10T04:00:00.000Z',
} as const;

describe('pollInterval', () => {
  it.each(['PENDING_PAYMENT', 'RECEIVED', 'PREPARING', 'READY'] as const)(
    'keeps polling while the order is %s',
    (status) => {
      expect(pollInterval(o(status))).toBe(POLL_INTERVAL_MS);
    },
  );

  it.each(['COLLECTED', 'CANCELLED'] as const)('stops once the order is %s', (status) => {
    expect(isFinal(status)).toBe(true);
    expect(pollInterval(o(status))).toBe(false);
  });

  it('polls before the first answer arrives', () => {
    expect(pollInterval(undefined)).toBe(POLL_INTERVAL_MS);
  });

  it('polls only now and then while the live stream is connected', () => {
    expect(pollInterval(o('PREPARING'), true)).toBe(LIVE_POLL_INTERVAL_MS);
    expect(pollInterval(o('COLLECTED'), true)).toBe(false);
  });
});

describe('checkoutPollInterval', () => {
  it('keeps polling while any order is still in progress', () => {
    expect(checkoutPollInterval([o('COLLECTED'), o('PREPARING')])).toBe(POLL_INTERVAL_MS);
  });

  it('stops once every order is collected or cancelled', () => {
    expect(checkoutPollInterval([o('COLLECTED'), o('CANCELLED')])).toBe(false);
  });

  it('polls before the first answer arrives', () => {
    expect(checkoutPollInterval(undefined)).toBe(POLL_INTERVAL_MS);
  });

  it('polls only now and then while the live stream is connected', () => {
    expect(checkoutPollInterval([o('READY'), o('PREPARING')], true)).toBe(LIVE_POLL_INTERVAL_MS);
    expect(checkoutPollInterval([o('COLLECTED'), o('CANCELLED')], true)).toBe(false);
  });
});

describe('stepState', () => {
  it.each([
    ['PENDING_PAYMENT', ['todo', 'todo', 'todo']],
    ['RECEIVED', ['now', 'todo', 'todo']],
    ['PREPARING', ['done', 'now', 'todo']],
    ['READY', ['done', 'done', 'now']],
    ['COLLECTED', ['done', 'done', 'done']],
  ] as const)('marks the steps for %s', (status, expected) => {
    const states = (['RECEIVED', 'PREPARING', 'READY'] as const).map((step) =>
      stepState(status, step),
    );
    expect(states).toEqual(expected);
  });
});

describe('a refund on its way', () => {
  it('keeps polling a cancelled order until its refund is done', () => {
    expect(isSettled(o('CANCELLED', pending))).toBe(false);
    expect(pollInterval(o('CANCELLED', pending))).toBe(POLL_INTERVAL_MS);
    // Often even with the live stream: it doesn't announce refunds.
    expect(pollInterval(o('CANCELLED', pending), true)).toBe(POLL_INTERVAL_MS);
    expect(pollInterval(o('CANCELLED', refunded))).toBe(false);
  });

  it('polls often for a refund even while another order is still cooking', () => {
    expect(checkoutPollInterval([o('PREPARING'), o('CANCELLED', pending)], true)).toBe(
      POLL_INTERVAL_MS,
    );
  });

  it('keeps polling a checkout until every refund in it is done', () => {
    expect(checkoutPollInterval([o('COLLECTED'), o('CANCELLED', pending)], true)).toBe(
      POLL_INTERVAL_MS,
    );
    expect(checkoutPollInterval([o('COLLECTED'), o('CANCELLED', refunded)])).toBe(false);
  });
});
