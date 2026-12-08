import type { OrderStatus } from '@stallcall/shared';
import type { Order } from './api.ts';

// How often the board asks order-service for news. While the live stream is
// connected, changes arrive the moment they happen, so polling is only a
// safety net; while it is down, polling is how new orders arrive.
export const LIVE_POLL_INTERVAL_MS = 30_000;
export const POLL_INTERVAL_MS = 5000;

// An order waiting or cooking this long is flagged as late.
export const LATE_AFTER_MINUTES = 15;

export type ColumnId = 'new' | 'preparing' | 'ready';

// Which column each status goes in. Collected and cancelled orders are done,
// so they leave the board.
// TODO(payment): PENDING_PAYMENT orders show as New until payment exists;
// then only paid (RECEIVED) orders should reach the kitchen.
const COLUMN_OF: Record<OrderStatus, ColumnId | null> = {
  PENDING_PAYMENT: 'new',
  RECEIVED: 'new',
  PREPARING: 'preparing',
  READY: 'ready',
  COLLECTED: null,
  CANCELLED: null,
};

// Orders split into the three columns, oldest first: the kitchen works
// through them in the order they came in.
export function toColumns(orders: readonly Order[]): Record<ColumnId, Order[]> {
  const columns: Record<ColumnId, Order[]> = { new: [], preparing: [], ready: [] };
  for (const order of orders) {
    const column = COLUMN_OF[order.status];
    if (column) columns[column].push(order);
  }
  for (const list of Object.values(columns)) {
    list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  return columns;
}

// Whole minutes since `iso`, never negative (phone and server clocks differ).
export function minutesSince(iso: string, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000));
}

// "just now", "1 min", "12 min"
export function formatMinutes(minutes: number): string {
  return minutes === 0 ? 'just now' : `${minutes} min`;
}
