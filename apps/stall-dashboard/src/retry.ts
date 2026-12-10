import { ApiError } from './api.ts';

// When to try a failed request again (TanStack Query's `retry`). A 4xx is
// the server's real answer (e.g. that stall doesn't exist): asking again gets the same answer,
// only seconds later. Anything else (a network failure, a 5xx) may well work
// soon: on free hosting a sleeping service answers 502 for up to a minute
// while it wakes. So keep trying for about as long as the wake-up banner
// waits, showing the loading state, rather than an error after a few seconds.
// (customer-web has the same rule.)
export const MAX_RETRIES = 10;

export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status < 500) return false;
  return failureCount < MAX_RETRIES;
}

// The pause before retry number `attempt` (from 0): 1, 2, 4, 8, then every
// 10 seconds. Ten retries take about 75 seconds in all.
export function retryDelay(attempt: number): number {
  return Math.min(1000 * 2 ** attempt, 10_000);
}
