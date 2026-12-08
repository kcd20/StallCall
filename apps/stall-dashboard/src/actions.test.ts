import { ORDER_STATUSES } from '@stallcall/shared';
import { describe, expect, it } from 'vitest';
import { canCancel, nextStep } from './actions.ts';

describe('nextStep', () => {
  it.each([
    ['RECEIVED', 'PREPARING', 'Start'],
    ['PREPARING', 'READY', 'Mark ready'],
    ['READY', 'COLLECTED', 'Collected'],
  ] as const)('moves %s on to %s with "%s"', (from, to, label) => {
    expect(nextStep(from)).toMatchObject({ to, label });
  });

  it.each(['PENDING_PAYMENT', 'COLLECTED', 'CANCELLED'] as const)(
    'offers nothing when %s',
    (status) => {
      expect(nextStep(status)).toBeNull();
    },
  );
});

describe('canCancel', () => {
  it('allows cancelling only before cooking starts', () => {
    expect(ORDER_STATUSES.filter(canCancel)).toEqual(['RECEIVED']);
  });
});
