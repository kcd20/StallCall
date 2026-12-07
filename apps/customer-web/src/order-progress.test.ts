import { describe, expect, it } from 'vitest';
import {
  checkoutPollInterval,
  isFinal,
  POLL_INTERVAL_MS,
  pollInterval,
  stepState,
} from './order-progress.ts';

describe('pollInterval', () => {
  it.each(['PENDING_PAYMENT', 'RECEIVED', 'PREPARING', 'READY'] as const)(
    'keeps polling while the order is %s',
    (status) => {
      expect(pollInterval(status)).toBe(POLL_INTERVAL_MS);
    },
  );

  it.each(['COLLECTED', 'CANCELLED'] as const)('stops once the order is %s', (status) => {
    expect(isFinal(status)).toBe(true);
    expect(pollInterval(status)).toBe(false);
  });

  it('polls before the first answer arrives', () => {
    expect(pollInterval(undefined)).toBe(POLL_INTERVAL_MS);
  });
});

describe('checkoutPollInterval', () => {
  it('keeps polling while any order is still in progress', () => {
    expect(checkoutPollInterval(['COLLECTED', 'PREPARING'])).toBe(POLL_INTERVAL_MS);
  });

  it('stops once every order is collected or cancelled', () => {
    expect(checkoutPollInterval(['COLLECTED', 'CANCELLED'])).toBe(false);
  });

  it('polls before the first answer arrives', () => {
    expect(checkoutPollInterval(undefined)).toBe(POLL_INTERVAL_MS);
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
