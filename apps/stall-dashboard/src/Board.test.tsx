import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Order } from './api.ts';
import { makeOrder, makeStall, STALL_ID } from './fixtures.ts';
import { LIVE_POLL_INTERVAL_MS, POLL_INTERVAL_MS } from './queue.ts';
import { FakeEventSource, jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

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

  it('leaves unpaid orders off the board', async () => {
    serve([
      makeOrder({ orderNumber: 'A006', status: 'PENDING_PAYMENT' }),
      makeOrder({ orderNumber: 'A007' }),
    ]);

    renderApp(BOARD);

    expect(await screen.findByRole('article', { name: 'Order A007' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Order A006' })).not.toBeInTheDocument();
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

    await vi.advanceTimersByTimeAsync(LIVE_POLL_INTERVAL_MS);

    expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Order A008' })).toBeInTheDocument();
  });
});

describe('Board live updates', () => {
  it("listens to the stall's stream and shows Live once connected", async () => {
    serve([]);
    FakeEventSource.autoOpen = false;
    renderApp(BOARD);
    await screen.findByText('No orders yet');

    expect(FakeEventSource.latest.url).toBe(`/api/live/streams/stalls/${STALL_ID}`);
    expect(screen.getByText('Connecting…')).toBeInTheDocument();

    act(() => FakeEventSource.latest.open());

    expect(await screen.findByText('Live')).toBeInTheDocument();
  });

  it('shows a new order the moment the stream says something changed', async () => {
    const fetch = serve([], [makeOrder({ orderNumber: 'A007' })]);
    renderApp(BOARD);
    await screen.findByText('Live');

    act(() =>
      FakeEventSource.latest.sendChange({ orderId: 'x', stallId: STALL_ID, status: 'RECEIVED' }),
    );

    // No waiting for a poll: the nudge fetches the orders straight away.
    expect(await screen.findByRole('article', { name: 'Order A007' })).toBeInTheDocument();
    expect(ordersFetches(fetch)).toBe(2);
  });

  it('shows an order in New the moment it is paid', async () => {
    const unpaid = makeOrder({ orderNumber: 'A008', status: 'PENDING_PAYMENT' });
    serve([unpaid], [{ ...unpaid, status: 'RECEIVED' }]);
    renderApp(BOARD);
    await screen.findByText('Live');
    expect(screen.getByText('No orders yet')).toBeInTheDocument();

    act(() =>
      FakeEventSource.latest.sendChange({
        orderId: unpaid.id,
        stallId: STALL_ID,
        status: 'RECEIVED',
      }),
    );

    const card = await within(column('New')).findByRole('article', { name: 'Order A008' });
    expect(card).toHaveTextContent('NEW');
  });

  it('only polls as a rare safety net while the stream is up', async () => {
    const fetch = serve([], [makeOrder({ orderNumber: 'A007' })]);
    renderApp(BOARD);
    await screen.findByText('Live');

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(ordersFetches(fetch)).toBe(1);

    await vi.advanceTimersByTimeAsync(LIVE_POLL_INTERVAL_MS - POLL_INTERVAL_MS);
    expect(await screen.findByRole('article', { name: 'Order A007' })).toBeInTheDocument();
  });

  it('falls back to polling every few seconds while the stream is down', async () => {
    serve([], [makeOrder({ orderNumber: 'A007' })]);
    FakeEventSource.autoOpen = false;
    renderApp(BOARD);
    await screen.findByText('No orders yet');

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);

    expect(await screen.findByRole('article', { name: 'Order A007' })).toBeInTheDocument();
    // Orders still arrive, so no alarm: just not instant.
    expect(screen.getByText('Connecting…')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('catches up on reconnect with whatever changed while the stream was down', async () => {
    const fetch = serve([], [makeOrder({ orderNumber: 'A007' })]);
    renderApp(BOARD);
    await screen.findByText('Live');

    act(() => FakeEventSource.latest.fail());
    expect(await screen.findByText('Connecting…')).toBeInTheDocument();
    act(() => FakeEventSource.latest.open());

    expect(await screen.findByRole('article', { name: 'Order A007' })).toBeInTheDocument();
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(ordersFetches(fetch)).toBe(2);
  });

  it('closes the stream when leaving the board', async () => {
    mockFetch({
      [STALL_URL]: () => jsonResponse(makeStall()),
      [ORDERS_URL]: () => jsonResponse({ orders: [] }),
      '/api/menu/stalls': () => jsonResponse({ stalls: [makeStall()] }),
    });
    renderApp(BOARD);
    await screen.findByText('Live');
    const stream = FakeEventSource.latest;

    await userEvent.click(screen.getByRole('link', { name: 'Switch stall' }));

    await screen.findByText('Which stall is this tablet for?');
    expect(stream.closed).toBe(true);
  });
});

function ordersFetches(fetch: ReturnType<typeof mockFetch>): number {
  return fetch.mock.calls.filter(([url]) => String(url) === ORDERS_URL).length;
}
