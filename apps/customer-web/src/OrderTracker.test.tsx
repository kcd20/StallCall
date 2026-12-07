import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeOrder, makeStall, ORDER_ID, STALL_ID } from './fixtures.ts';
import { POLL_INTERVAL_MS } from './order-progress.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALL_URL = `/api/menu/stalls/${STALL_ID}`;
const ORDER_URL = `/api/order/orders/${ORDER_ID}`;

function statusCard() {
  return screen.getByRole('region', { name: 'Order status' });
}

function ordersFetched(fetch: ReturnType<typeof mockFetch>) {
  return fetch.mock.calls.filter(([url]) => url === ORDER_URL).length;
}

// Fake clock, so the 5-second polls can be skipped through instantly.
// shouldAdvanceTime keeps promises and Testing Library's waits working.
function useFakeClock() {
  vi.useFakeTimers({ shouldAdvanceTime: true });
}

afterEach(() => {
  vi.useRealTimers();
});

describe('OrderTracker', () => {
  it('shows the order number, status, items and total', async () => {
    mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'RECEIVED' })),
      [STALL_URL]: () => jsonResponse(makeStall()),
    });

    renderApp(`/orders/${ORDER_ID}`);

    expect(await screen.findByText('A001')).toBeInTheDocument();
    expect(statusCard()).toHaveTextContent('Received');
    expect(await within(statusCard()).findByText('5 min')).toBeInTheDocument();
    expect(screen.getByText('Ah Kow Chicken Rice')).toBeInTheDocument();
    const items = screen.getByRole('region', { name: 'Your items' });
    expect(items).toHaveTextContent('For Mei Ling');
    expect(items).toHaveTextContent('2× Steamed Chicken Rice');
    expect(items).toHaveTextContent('S$14.00');
  });

  it('marks how far along the order is', async () => {
    mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'PREPARING' })),
      [STALL_URL]: () => jsonResponse(makeStall()),
    });

    renderApp(`/orders/${ORDER_ID}`);

    const steps = await screen.findByRole('list', { name: 'Progress' });
    expect(
      within(steps)
        .getAllByRole('listitem')
        .map((li) => li.textContent?.replace('✓', '')),
    ).toEqual(['Received (done)', 'Preparing (now)', 'Ready']);
  });

  it('picks up status changes by asking again every few seconds', async () => {
    useFakeClock();
    mockFetch({
      [ORDER_URL]: [
        () => jsonResponse(makeOrder({ status: 'RECEIVED' })),
        () => jsonResponse(makeOrder({ status: 'READY' })),
      ],
      [STALL_URL]: () => jsonResponse(makeStall()),
    });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText('A001');

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);

    expect(await within(statusCard()).findByText('Ready! Collect at')).toBeInTheDocument();
    expect(statusCard()).toHaveTextContent('#01-05');
  });

  it('stops asking once the order is collected', async () => {
    useFakeClock();
    const fetch = mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'COLLECTED' })),
      [STALL_URL]: () => jsonResponse(makeStall()),
    });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText('Enjoy!');

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);

    expect(ordersFetched(fetch)).toBe(1);
    expect(screen.queryByText(/updates by itself/)).not.toBeInTheDocument();
  });

  it('warns when updates stop arriving, but keeps showing the order', async () => {
    useFakeClock();
    mockFetch({
      [ORDER_URL]: [
        () => jsonResponse(makeOrder({ status: 'PREPARING' })),
        () => Promise.reject(new TypeError('Failed to fetch')),
      ],
      [STALL_URL]: () => jsonResponse(makeStall()),
    });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText('A001');

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);

    expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
    expect(screen.getByText('A001')).toBeInTheDocument();
    expect(statusCard()).toHaveTextContent('Preparing');
  });

  it('shows a cancelled order without the progress steps', async () => {
    mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'CANCELLED' })),
      [STALL_URL]: () => jsonResponse(makeStall()),
    });

    renderApp(`/orders/${ORDER_ID}`);

    expect(
      await screen.findByText('Cancelled', { selector: 'span:not([data-status])' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Progress' })).not.toBeInTheDocument();
  });

  it('says so when the order does not exist', async () => {
    mockFetch({ [ORDER_URL]: () => jsonResponse({ message: 'Order not found' }, 404) });

    renderApp(`/orders/${ORDER_ID}`);

    expect(await screen.findByRole('heading', { name: 'Order not found' })).toBeInTheDocument();
  });

  it('still shows the order when menu-service is down', async () => {
    mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'RECEIVED' })),
      [STALL_URL]: () => jsonResponse({}, 500),
    });

    renderApp(`/orders/${ORDER_ID}`);

    expect(await screen.findByText('A001')).toBeInTheDocument();
    expect(statusCard()).toHaveTextContent('Soon');
  });
});
