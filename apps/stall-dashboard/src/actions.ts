import type { OrderStatus } from '@stallcall/shared';

export interface NextStep {
  to: OrderStatus;
  label: string; // on the big button
  busyLabel: string; // while the change is being saved
}

// The one big button on each card: the next step in the kitchen.
// Mirrors order-service's state machine (order-status.ts).
const NEXT_STEP: Record<OrderStatus, NextStep | null> = {
  // TODO(payment): payment-service will move paid orders to RECEIVED itself;
  // then unpaid orders get no button here.
  PENDING_PAYMENT: { to: 'RECEIVED', label: 'Accept', busyLabel: 'Accepting…' },
  RECEIVED: { to: 'PREPARING', label: 'Start', busyLabel: 'Starting…' },
  PREPARING: { to: 'READY', label: 'Mark ready', busyLabel: 'Marking ready…' },
  READY: { to: 'COLLECTED', label: 'Collected', busyLabel: 'Saving…' },
  COLLECTED: null,
  CANCELLED: null,
};

export function nextStep(status: OrderStatus): NextStep | null {
  return NEXT_STEP[status];
}

// Orders can be cancelled until cooking starts.
export function canCancel(status: OrderStatus): boolean {
  return status === 'PENDING_PAYMENT' || status === 'RECEIVED';
}
