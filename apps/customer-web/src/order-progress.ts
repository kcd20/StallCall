import type { OrderStatus } from '@stallcall/shared';

// How often the tracker asks order-service for news.
// TODO(week 3): replace polling with live updates pushed from the server.
export const POLL_INTERVAL_MS = 5000;

// Once an order is collected or cancelled it never changes again.
export function isFinal(status: OrderStatus): boolean {
  return status === 'COLLECTED' || status === 'CANCELLED';
}

// For TanStack Query's refetchInterval: keep asking until the order is final.
export function pollInterval(status: OrderStatus | undefined): number | false {
  return status && isFinal(status) ? false : POLL_INTERVAL_MS;
}

// The same for a checkout: keep asking until every stall's order is final.
export function checkoutPollInterval(statuses: OrderStatus[] | undefined): number | false {
  return statuses && statuses.every(isFinal) ? false : POLL_INTERVAL_MS;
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
