import { ORDER_STATUSES } from '@stallcall/shared';
import { describe, expect, it } from 'vitest';
import { canCancel, nextStep } from './actions.ts';

describe('nextStep', () => {
  it.each([
    ['PENDING_PAYMENT', 'RECEIVED', 'Accept'],
    ['RECEIVED', 'PREPARING', 'Start'],
    ['PREPARING', 'READY', 'Mark ready'],
    ['READY', 'COLLECTED', 'Collected'],
  ] as const)('moves %s on to %s with "%s"', (from, to, label) => {
    expect(nextStep(from)).toMatchObject({ to, label });
  });

  it.each(['COLLECTED', 'CANCELLED'] as const)('offers nothing once %s', (status) => {
    expect(nextStep(status)).toBeNull();
  });
});

describe('canCancel', () => {
  it('allows cancelling only before cooking starts', () => {
    expect(ORDER_STATUSES.filter(canCancel)).toEqual(['PENDING_PAYMENT', 'RECEIVED']);
  });
});
