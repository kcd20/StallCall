import type { OrderStatus } from '@stallcall/shared';

// The order lifecycle. Each status lists the statuses it may move to next;
// anything not listed is refused. Pure data and functions: no database, no
// HTTP, so every rule can be unit-tested on its own.
//
//   PENDING_PAYMENT → RECEIVED | CANCELLED
//   RECEIVED        → PREPARING | CANCELLED
//   PREPARING       → READY
//   READY           → COLLECTED
//   COLLECTED, CANCELLED: final, no way out
//
// Typed as Record<OrderStatus, ...> so adding a status to @stallcall/shared
// fails the build until it gets a row here.
const NEXT_STATUSES: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING_PAYMENT: ['RECEIVED', 'CANCELLED'],
  RECEIVED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY'],
  READY: ['COLLECTED'],
  COLLECTED: [],
  CANCELLED: [],
};

// What a stall's board shows: paid and not yet collected. Unpaid orders
// aren't for the kitchen yet; collected and cancelled ones are done.
export const BOARD_STATUSES: readonly OrderStatus[] = ['RECEIVED', 'PREPARING', 'READY'];

export function allowedNextStatuses(from: OrderStatus): readonly OrderStatus[] {
  return NEXT_STATUSES[from];
}

export type TransitionCheck = { ok: true } | { ok: false; message: string };

// Returns a result instead of throwing, so the caller decides what a refusal
// means (order-service turns it into a 409 Conflict).
export function checkTransition(from: OrderStatus, to: OrderStatus): TransitionCheck {
  const allowed = NEXT_STATUSES[from];
  if (allowed.includes(to)) {
    return { ok: true };
  }

  if (from === to) {
    return { ok: false, message: `Order is already ${from}` };
  }
  if (allowed.length === 0) {
    return { ok: false, message: `Order is ${from}, which is final; it cannot change status` };
  }
  return {
    ok: false,
    message: `Cannot move an order from ${from} to ${to}; allowed next: ${allowed.join(', ')}`,
  };
}
