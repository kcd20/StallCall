import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CHECKOUT_ID, makeCheckout, makeOrder, makeStall, ORDER_ID, STALL_ID } from './fixtures.ts';
import { LIVE_POLL_INTERVAL_MS, POLL_INTERVAL_MS } from './order-progress.ts';
import { FakeEventSource, jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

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
  it('says how many orders are ahead while it waits, and adds them to the wait', async () => {
    mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'RECEIVED' })),
      [STALL_URL]: () => jsonResponse(makeStall({ avgPrepMinutes: 5 })),
      [`${ORDER_URL}/queue`]: () => jsonResponse({ ordersAhead: 3 }),
    });

    renderApp(`/orders/${ORDER_ID}`);

    await screen.findByText('A001');
    expect(
      await within(statusCard()).findByText('3 orders ahead of you at Ah Kow Chicken Rice.'),
    ).toBeInTheDocument();
    expect(within(statusCard()).getByText('8 min')).toBeInTheDocument();
  });

  it("stops counting the queue once it's being cooked", async () => {
    const fetch = mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'PREPARING' })),
      [STALL_URL]: () => jsonResponse(makeStall({ avgPrepMinutes: 5 })),
    });

    renderApp(`/orders/${ORDER_ID}`);

    await screen.findByText('A001');
    expect(await within(statusCard()).findByText('5 min')).toBeInTheDocument();
    expect(fetch.mock.calls.map(([url]) => String(url))).not.toContain(`${ORDER_URL}/queue`);
  });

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

  it("links an unpaid order to its checkout's Pay screen", async () => {
    mockFetch({
      [ORDER_URL]: () =>
        jsonResponse(makeOrder({ status: 'PENDING_PAYMENT', checkoutId: CHECKOUT_ID })),
      [STALL_URL]: () => jsonResponse(makeStall()),
    });

    renderApp(`/orders/${ORDER_ID}`);

    expect(
      await within(await screen.findByRole('region', { name: 'Order status' })).findByText(
        'Not paid yet',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Pay now' })).toHaveAttribute(
      'href',
      `/checkouts/${CHECKOUT_ID}/pay`,
    );
  });

  it('says a payment that came too late is going back', async () => {
    const refund = { status: 'PENDING', amountCents: 1400, refundedAt: null } as const;
    mockFetch({
      [ORDER_URL]: () =>
        jsonResponse(makeOrder({ status: 'CANCELLED', checkoutId: CHECKOUT_ID, refund })),
      [STALL_URL]: () => jsonResponse(makeStall()),
      [`/api/order/checkouts/${CHECKOUT_ID}`]: () =>
        jsonResponse({ ...makeCheckout(), expiredAt: '2099-01-01T09:47:00.000Z' }),
    });

    renderApp(`/orders/${ORDER_ID}`);

    const card = await screen.findByRole('region', { name: 'Order status' });
    expect(await within(card).findByText('Refund of S$14.00 on its way')).toBeInTheDocument();
    expect(card).toHaveTextContent('your payment, which came too late, is going back to you');
    expect(card).not.toHaveTextContent('haven’t been charged');
    // Still updating until the refund is done.
    expect(screen.getByText(/updates by itself/)).toBeInTheDocument();
  });

  it('says when an order was cancelled for not being paid in time', async () => {
    mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'CANCELLED', checkoutId: CHECKOUT_ID })),
      [STALL_URL]: () => jsonResponse(makeStall()),
      [`/api/order/checkouts/${CHECKOUT_ID}`]: () =>
        jsonResponse({ ...makeCheckout(), expiredAt: '2099-01-01T09:47:00.000Z' }),
    });

    renderApp(`/orders/${ORDER_ID}`);

    const card = await screen.findByRole('region', { name: 'Order status' });
    expect(await within(card).findByText('Not paid in time')).toBeInTheDocument();
    expect(card).toHaveTextContent('you haven’t been charged');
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

  it('shows a status change the moment the stream says so', async () => {
    const fetch = mockFetch({
      [ORDER_URL]: [
        () => jsonResponse(makeOrder({ status: 'RECEIVED' })),
        () => jsonResponse(makeOrder({ status: 'READY' })),
      ],
      [STALL_URL]: () => jsonResponse(makeStall()),
    });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText('A001');
    expect(FakeEventSource.latest.url).toBe(`/api/live/streams/orders/${ORDER_ID}`);

    act(() =>
      FakeEventSource.latest.sendChange({ orderId: ORDER_ID, stallId: STALL_ID, status: 'READY' }),
    );

    expect(await within(statusCard()).findByText('Ready! Collect at')).toBeInTheDocument();
    expect(ordersFetched(fetch)).toBe(2);
  });

  it('catches up after the stream reconnects', async () => {
    mockFetch({
      [ORDER_URL]: [
        () => jsonResponse(makeOrder({ status: 'RECEIVED' })),
        () => jsonResponse(makeOrder({ status: 'PREPARING' })),
      ],
      [STALL_URL]: () => jsonResponse(makeStall()),
    });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText('A001');

    act(() => FakeEventSource.latest.fail());
    act(() => FakeEventSource.latest.open());

    expect(await within(statusCard()).findByText('Your food is being cooked now.')).toBeVisible();
  });

  it('does not keep listening to an order that is already collected', async () => {
    mockFetch({
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'COLLECTED' })),
      [STALL_URL]: () => jsonResponse(makeStall()),
    });
    renderApp(`/orders/${ORDER_ID}`);
    await screen.findByText('Enjoy!');

    expect(FakeEventSource.instances.every((source) => source.closed)).toBe(true);
  });

  it('falls back to asking every few seconds while the stream is down', async () => {
    useFakeClock();
    FakeEventSource.autoOpen = false;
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

    await vi.advanceTimersByTimeAsync(LIVE_POLL_INTERVAL_MS);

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
