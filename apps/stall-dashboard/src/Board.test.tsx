import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from './api.ts';
import { makeOrder, makeStall, STALL_ID } from './fixtures.ts';
import { POLL_INTERVAL_MS } from './queue.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALL_URL = `/api/menu/stalls/${STALL_ID}`;
const ORDERS_URL = `/api/order/stalls/${STALL_ID}/orders`;
const BOARD = `/stalls/${STALL_ID}`;

// "Now" for every test: 12:20 UTC. Orders below are placed minutes before.
const NOW = Date.parse('2026-12-07T04:20:00.000Z');
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

function serve(...orderLists: Order[][]) {
  return mockFetch({
    [STALL_URL]: () => jsonResponse(makeStall()),
    [ORDERS_URL]: orderLists.map((orders) => () => jsonResponse({ orders })),
  });
}

const column = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  // A fake clock: fixed "now", and 5-second polls can be skipped through.
  vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Board', () => {
  it('shows three empty columns when there are no orders', async () => {
    serve([]);

    renderApp(BOARD);

    expect(await screen.findByText('No orders yet')).toBeInTheDocument();
    expect(column('Preparing')).toHaveTextContent('Nothing cooking');
    expect(column('Ready')).toHaveTextContent('Nothing to collect');
    expect(screen.getByText('Live')).toBeInTheDocument();
  });

  it('puts each order in its column with a count', async () => {
    serve([
      makeOrder({ orderNumber: 'A003', status: 'RECEIVED' }),
      makeOrder({ orderNumber: 'A002', status: 'PREPARING' }),
      makeOrder({ orderNumber: 'A001', status: 'READY' }),
      makeOrder({ orderNumber: 'A000', status: 'COLLECTED' }),
    ]);

    renderApp(BOARD);

    await screen.findByRole('article', { name: 'Order A003' });
    expect(within(column('New')).getByRole('article')).toHaveAccessibleName('Order A003');
    expect(within(column('Preparing')).getByRole('article')).toHaveAccessibleName('Order A002');
    expect(within(column('Ready')).getByRole('article')).toHaveAccessibleName('Order A001');
    expect(screen.queryByRole('article', { name: 'Order A000' })).not.toBeInTheDocument();
    expect(within(column('New')).getByText('1')).toBeInTheDocument();
  });

  it("shows what to cook, with the customer's notes", async () => {
    serve([makeOrder({ orderNumber: 'A003', customerName: 'Mei Ling' })]);

    renderApp(BOARD);

    const card = await screen.findByRole('article', { name: 'Order A003' });
    expect(card).toHaveTextContent('Mei Ling');
    expect(card).toHaveTextContent('2×Steamed Chicken Riceless rice');
    expect(card).toHaveTextContent('1×Oyster Sauce Kailan');
    expect(card).toHaveTextContent('NEW');
  });

  it('lists the oldest order first in each column', async () => {
    serve([
      makeOrder({ orderNumber: 'A005', createdAt: minutesAgo(1) }),
      makeOrder({ orderNumber: 'A004', createdAt: minutesAgo(6) }),
    ]);

    renderApp(BOARD);

    await screen.findByRole('article', { name: 'Order A004' });
    expect(
      within(column('New'))
        .getAllByRole('article')
        .map((card) => card.getAttribute('aria-label')),
    ).toEqual(['Order A004', 'Order A005']);
  });

  it('shows how long each order has waited, and flags late ones', async () => {
    serve([
      makeOrder({ orderNumber: 'A004', updatedAt: minutesAgo(3) }),
      makeOrder({ orderNumber: 'A001', status: 'PREPARING', updatedAt: minutesAgo(20) }),
    ]);

    renderApp(BOARD);

    expect(await screen.findByRole('article', { name: 'Order A004' })).toHaveTextContent(
      '3 minwaiting',
    );
    expect(screen.getByRole('article', { name: 'Order A001' })).toHaveTextContent('20 minlate');
  });

  it('marks orders that are not paid yet', async () => {
    serve([makeOrder({ orderNumber: 'A006', status: 'PENDING_PAYMENT' })]);

    renderApp(BOARD);

    expect(await screen.findByRole('article', { name: 'Order A006' })).toHaveTextContent(
      'Awaiting payment',
    );
  });

  it('picks up new orders by asking again every few seconds', async () => {
    serve([], [makeOrder({ orderNumber: 'A007' })]);
    renderApp(BOARD);
    await screen.findByText('No orders yet');

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);

    expect(await screen.findByRole('article', { name: 'Order A007' })).toBeInTheDocument();
  });

  it('warns when updates stop, but keeps the last known orders on screen', async () => {
    mockFetch({
      [STALL_URL]: () => jsonResponse(makeStall()),
      [ORDERS_URL]: [
        () => jsonResponse({ orders: [makeOrder({ orderNumber: 'A008' })] }),
        () => Promise.reject(new TypeError('Failed to fetch')),
      ],
    });
    renderApp(BOARD);
    await screen.findByRole('article', { name: 'Order A008' });

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);

    expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Order A008' })).toBeInTheDocument();
  });
});
