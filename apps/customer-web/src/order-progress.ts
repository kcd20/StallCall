import type { OrderStatus } from '@stallcall/shared';

// How often the trackers ask order-service for news. While the live stream is
// connected, changes arrive the moment they happen, so polling is only a
// safety net; while it is down, polling is how changes arrive.
export const LIVE_POLL_INTERVAL_MS = 30_000;
export const POLL_INTERVAL_MS = 5000;

// Once an order is collected or cancelled it never changes again.
export function isFinal(status: OrderStatus): boolean {
  return status === 'COLLECTED' || status === 'CANCELLED';
}

// For TanStack Query's refetchInterval: keep asking until the order is final,
// rarely while the live stream is connected.
export function pollInterval(status: OrderStatus | undefined, streaming = false): number | false {
  if (status && isFinal(status)) return false;
  return streaming ? LIVE_POLL_INTERVAL_MS : POLL_INTERVAL_MS;
}

// The same for a checkout: keep asking until every stall's order is final.
export function checkoutPollInterval(
  statuses: OrderStatus[] | undefined,
  streaming = false,
): number | false {
  if (statuses && statuses.every(isFinal)) return false;
  return streaming ? LIVE_POLL_INTERVAL_MS : POLL_INTERVAL_MS;
}

export type StepState = 'done' | 'now' | 'todo';

export const STEPS = ['RECEIVED', 'PREPARING', 'READY'] as const;
export type Step = (typeof STEPS)[number];

// Where each status sits on the way to collection.
const PROGRESS: Record<Exclude<OrderStatus, 'CANCELLED'>, number> = {
  PENDING_PAYMENT: 0,
  RECEIVED: 1,
  PREPARING: 2,
  READY: 3,
  COLLECTED: 4,
};

// Whether a step in the Received → Preparing → Ready list is behind the
// order, is where the order is now, or is still to come.
export function stepState(status: Exclude<OrderStatus, 'CANCELLED'>, step: Step): StepState {
  const at = PROGRESS[status];
  const stepAt = PROGRESS[step];
  if (at > stepAt) return 'done';
  return at === stepAt ? 'now' : 'todo';
}
