import { ApiError } from './api.ts';

// When to try a failed request again (TanStack Query's `retry`). A network
// failure or a 5xx may well work a moment later, so up to 3 retries. A 4xx is
// the server's real answer (e.g. that stall doesn't exist): asking again gets
// the same answer, only seconds later. (customer-web has the same rule.)
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status < 500) return false;
  return failureCount < 3;
}
