import { describe, expect, it } from 'vitest';
import { ApiError } from './api.ts';
import { MAX_RETRIES, retryDelay, shouldRetry } from './retry.ts';

const answered = (status: number) => new ApiError('GET', '/api/x', status);

describe('shouldRetry', () => {
  it('keeps retrying network failures and server errors while a service may be waking', () => {
    for (const error of [new TypeError('Failed to fetch'), answered(502), answered(503)]) {
      expect(shouldRetry(0, error)).toBe(true);
      expect(shouldRetry(MAX_RETRIES - 1, error)).toBe(true);
      expect(shouldRetry(MAX_RETRIES, error)).toBe(false);
    }
  });

  it("never retries the server's own answer, such as not found", () => {
    for (const status of [400, 404, 409]) expect(shouldRetry(0, answered(status))).toBe(false);
  });
});

describe('retryDelay', () => {
  it('backs off to every 10 seconds, covering about as long as a wake-up', () => {
    expect([0, 1, 2, 3, 4, 9].map(retryDelay)).toEqual([1000, 2000, 4000, 8000, 10_000, 10_000]);
    const total = Array.from({ length: MAX_RETRIES }, (_, i) => retryDelay(i)).reduce(
      (a, b) => a + b,
    );
    // A sleeping service takes up to a minute to wake.
    expect(total).toBeGreaterThanOrEqual(60_000);
    expect(total).toBeLessThanOrEqual(90_000);
  });
});
