import { describe, expect, it } from 'vitest';
import { ApiError } from './api.ts';
import { shouldRetry } from './retry.ts';

const answered = (status: number) => new ApiError('GET', '/api/x', status);

describe('shouldRetry', () => {
  it('retries network failures and server errors up to 3 times', () => {
    for (const error of [new TypeError('Failed to fetch'), answered(503)]) {
      expect([0, 1, 2, 3].map((failures) => shouldRetry(failures, error))).toEqual([
        true,
        true,
        true,
        false,
      ]);
    }
  });

  it("never retries the server's own answer, such as not found or too late", () => {
    for (const status of [400, 404, 409]) expect(shouldRetry(0, answered(status))).toBe(false);
  });
});
