import { describe, expect, it } from 'vitest';
import { formatTime, isPastDeadline } from './deadline.ts';

describe('formatTime', () => {
  it('shows Singapore time, whatever the device is set to', () => {
    expect(formatTime('2099-01-01T09:42:00.000Z')).toBe('5:42 pm');
    expect(formatTime('2099-01-01T01:05:00.000Z')).toBe('9:05 am');
  });
});

describe('isPastDeadline', () => {
  const deadline = '2099-01-01T09:42:00.000Z';
  const at = (iso: string) => Date.parse(iso);

  it('is false before the deadline and true from it on', () => {
    const checkout = { expiresAt: deadline, expiredAt: null };
    expect(isPastDeadline(checkout, at('2099-01-01T09:41:59.999Z'))).toBe(false);
    expect(isPastDeadline(checkout, at(deadline))).toBe(true);
  });

  it('is true once the checkout has expired, whatever the clock says', () => {
    const checkout = { expiresAt: deadline, expiredAt: '2099-01-01T09:47:00.000Z' };
    expect(isPastDeadline(checkout, at('2026-01-01T00:00:00.000Z'))).toBe(true);
  });
});
