import { describe, expect, it } from 'vitest';
import type { Order } from './api.ts';
import { makeOrder } from './fixtures.ts';
import { formatMinutes, minutesSince, toColumns } from './queue.ts';

const at = (minute: number) => `2026-12-07T04:${String(minute).padStart(2, '0')}:00.000Z`;

function order(orderNumber: string, status: Order['status'], minute: number): Order {
  return makeOrder({ id: orderNumber, orderNumber, status, createdAt: at(minute) });
}

describe('toColumns', () => {
  it('puts each order in the column for its status', () => {
    const columns = toColumns([
      order('A2', 'RECEIVED', 2),
      order('A3', 'PREPARING', 3),
      order('A4', 'READY', 4),
    ]);

    expect(columns.new.map((o) => o.orderNumber)).toEqual(['A2']);
    expect(columns.preparing.map((o) => o.orderNumber)).toEqual(['A3']);
    expect(columns.ready.map((o) => o.orderNumber)).toEqual(['A4']);
  });

  it('leaves unpaid orders off the board: they are not for the kitchen yet', () => {
    const columns = toColumns([order('A1', 'PENDING_PAYMENT', 1)]);

    expect(Object.values(columns).flat()).toEqual([]);
  });

  it('leaves collected and cancelled orders off the board', () => {
    const columns = toColumns([order('A1', 'COLLECTED', 1), order('A2', 'CANCELLED', 2)]);

    expect(Object.values(columns).flat()).toEqual([]);
  });

  it('lists the oldest order first, though the API sends newest first', () => {
    const columns = toColumns([order('A3', 'RECEIVED', 30), order('A1', 'RECEIVED', 10)]);

    expect(columns.new.map((o) => o.orderNumber)).toEqual(['A1', 'A3']);
  });
});

describe('minutesSince', () => {
  it('counts whole minutes', () => {
    expect(minutesSince(at(10), Date.parse(at(13)) + 59_000)).toBe(3);
  });

  it('never goes below 0 when the clocks disagree', () => {
    expect(minutesSince(at(10), Date.parse(at(9)))).toBe(0);
  });
});

describe('formatMinutes', () => {
  it.each([
    [0, 'just now'],
    [1, '1 min'],
    [12, '12 min'],
  ])('shows %i as "%s"', (minutes, text) => {
    expect(formatMinutes(minutes)).toBe(text);
  });
});
