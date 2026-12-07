import { ORDER_STATUSES, type OrderStatus } from '@stallcall/shared';
import { describe, expect, it } from 'vitest';
import { allowedNextStatuses, checkTransition } from './order-status.js';

// The spec's transitions, written out independently of the module so the
// test catches a typo in either place.
const VALID: ReadonlyArray<[OrderStatus, OrderStatus]> = [
  ['PENDING_PAYMENT', 'RECEIVED'],
  ['PENDING_PAYMENT', 'CANCELLED'],
  ['RECEIVED', 'PREPARING'],
  ['RECEIVED', 'CANCELLED'],
  ['PREPARING', 'READY'],
  ['READY', 'COLLECTED'],
];

const isValid = (from: OrderStatus, to: OrderStatus) =>
  VALID.some(([f, t]) => f === from && t === to);

// Every possible (from, to) pair: 6 × 6 = 36.
const ALL_PAIRS = ORDER_STATUSES.flatMap((from) =>
  ORDER_STATUSES.map((to) => [from, to] as [OrderStatus, OrderStatus]),
);
const INVALID = ALL_PAIRS.filter(([from, to]) => !isValid(from, to));

describe('checkTransition', () => {
  it('covers all 36 pairs: 6 valid, 30 invalid', () => {
    expect(ALL_PAIRS).toHaveLength(36);
    expect(VALID).toHaveLength(6);
    expect(INVALID).toHaveLength(30);
  });

  it.each(VALID)('allows %s → %s', (from, to) => {
    expect(checkTransition(from, to)).toEqual({ ok: true });
  });

  it.each(INVALID)('refuses %s → %s with a message', (from, to) => {
    const result = checkTransition(from, to);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain(from);
    }
  });

  it('lists what is allowed when a jump is refused', () => {
    expect(checkTransition('READY', 'RECEIVED')).toEqual({
      ok: false,
      message: 'Cannot move an order from READY to RECEIVED; allowed next: COLLECTED',
    });
  });

  it('explains a no-op change', () => {
    expect(checkTransition('PREPARING', 'PREPARING')).toEqual({
      ok: false,
      message: 'Order is already PREPARING',
    });
  });

  it('explains that final statuses cannot change', () => {
    expect(checkTransition('COLLECTED', 'READY')).toEqual({
      ok: false,
      message: 'Order is COLLECTED, which is final; it cannot change status',
    });
  });
});

describe('allowedNextStatuses', () => {
  it('matches the valid transitions for every status', () => {
    for (const from of ORDER_STATUSES) {
      const expected = VALID.filter(([f]) => f === from).map(([, to]) => to);
      expect(allowedNextStatuses(from)).toEqual(expected);
    }
  });

  it('has nothing after a final status', () => {
    expect(allowedNextStatuses('COLLECTED')).toEqual([]);
    expect(allowedNextStatuses('CANCELLED')).toEqual([]);
  });
});
