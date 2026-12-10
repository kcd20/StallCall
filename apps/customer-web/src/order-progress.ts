import type { Order, OrderStatus } from '@stallcall/shared';
import { formatPrice } from './money.ts';

// How often the trackers ask order-service for news. While the live stream is
// connected, changes arrive the moment they happen, so polling is only a
// safety net; while it is down, polling is how changes arrive.
export const LIVE_POLL_INTERVAL_MS = 30_000;
export const POLL_INTERVAL_MS = 5000;

// Once an order is collected or cancelled it never changes again.
export function isFinal(status: OrderStatus): boolean {
  return status === 'COLLECTED' || status === 'CANCELLED';
}

type Progress = Pick<Order, 'status' | 'refund'>;

// Nothing more will happen: the order is final, and any refund it's owed has
// been made. (A cancelled order's refund can still be on its way.)
export function isSettled(order: Progress): boolean {
  return isFinal(order.status) && order.refund?.status !== 'PENDING';
}

// For TanStack Query's refetchInterval: keep asking until the order is
// settled, rarely while the live stream is connected.
export function pollInterval(order: Progress | undefined, streaming = false): number | false {
  return checkoutPollInterval(order && [order], streaming);
}

// The same for a checkout: keep asking until every stall's order is settled.
export function checkoutPollInterval(
  orders: Progress[] | undefined,
  streaming = false,
): number | false {
  if (orders?.every(isSettled)) return false;
  // A refund on its way isn't a status change, so the live stream won't
  // announce it: ask often until it's done (usually moments).
  if (orders?.some((order) => order.refund?.status === 'PENDING')) return POLL_INTERVAL_MS;
  return streaming ? LIVE_POLL_INTERVAL_MS : POLL_INTERVAL_MS;
}

// What a refund says to the customer: on its way, then done.
export function refundText(refund: NonNullable<Order['refund']>): string {
  const amount = formatPrice(refund.amountCents);
  return refund.status === 'PENDING' ? `Refund of ${amount} on its way` : `${amount} refunded`;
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
