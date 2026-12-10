import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Stall } from './api.ts';
import { CHECKOUT_ID, LAKSA_STALL_ID, makeCheckout, makeStall, ORDER_ID } from './fixtures.ts';
import { LIVE_POLL_INTERVAL_MS, POLL_INTERVAL_MS } from './order-progress.ts';
import { FakeEventSource, jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const CHECKOUT_URL = `/api/order/checkouts/${CHECKOUT_ID}`;
const STALLS_URL = '/api/menu/stalls';

function stallSummaries(): Stall[] {
  const { dishes: _rice, ...rice } = makeStall();
  const { dishes: _laksa, ...laksa } = makeStall({
    id: LAKSA_STALL_ID,
    name: 'Katong Laksa',
    stallNumber: '#01-42',
  });
  return [rice, laksa];
}

const serveStalls = () => jsonResponse({ stalls: stallSummaries() });

afterEach(() => {
  vi.useRealTimers();
});

describe('CheckoutTracker', () => {
  it("shows each stall's order with its status, and the grand total", async () => {
    mockFetch({
      [CHECKOUT_URL]: () => jsonResponse(makeCheckout(['PREPARING', 'RECEIVED'])),
      [STALLS_URL]: serveStalls,
    });

    renderApp(`/checkouts/${CHECKOUT_ID}`);

    expect(await screen.findByText('2 stalls · Total S$20.50')).toBeInTheDocument();
    const rice = await screen.findByRole('article', { name: 'Ah Kow Chicken Rice' });
    expect(rice).toHaveTextContent('A001');
    expect(rice).toHaveTextContent('Preparing');
    expect(rice).toHaveTextContent('2× Steamed Chicken Rice');
    expect(rice).toHaveTextContent('S$14.00');
    const laksa = screen.getByRole('article', { name: 'Katong Laksa' });
    expect(laksa).toHaveTextContent('A002');
    expect(laksa).toHaveTextContent('#01-42');
    expect(laksa).toHaveTextContent('S$6.50');
  });

  it('asks for payment while the checkout is unpaid', async () => {
    mockFetch({
      [CHECKOUT_URL]: () => jsonResponse(makeCheckout(['PENDING_PAYMENT', 'PENDING_PAYMENT'])),
      [STALLS_URL]: serveStalls,
    });

    renderApp(`/checkouts/${CHECKOUT_ID}`);

    const payment = await screen.findByRole('region', { name: 'Payment' });
    expect(payment).toHaveTextContent(
      'Not paid yet. Pay by 5:42 pm and your orders go to the stalls.',
    );
    expect(within(payment).getByRole('link', { name: 'Pay S$20.50' })).toHaveAttribute(
      'href',
      `/checkouts/${CHECKOUT_ID}/pay`,
    );
    expect(screen.queryByText(/Collect each order/)).not.toBeInTheDocument();
  });

  it('says when the orders were not paid in time, and offers to order again', async () => {
    mockFetch({
      [CHECKOUT_URL]: () =>
        jsonResponse({
          ...makeCheckout(['CANCELLED', 'CANCELLED']),
          expiredAt: '2099-01-01T09:47:00.000Z',
        }),
      [STALLS_URL]: serveStalls,
    });

    renderApp(`/checkouts/${CHECKOUT_ID}`);

    const payment = await screen.findByRole('region', { name: 'Payment' });
    expect(payment).toHaveTextContent(
      'Not paid in time. These orders weren’t paid for by 5:42 pm, so they won’t go to the stalls. You haven’t been charged.',
    );
    expect(within(payment).getByRole('link', { name: 'Order again' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('link', { name: /^Pay/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Collect each order/)).not.toBeInTheDocument();
  });

  it('stops offering to pay once the deadline has passed, before the orders are cancelled', async () => {
    mockFetch({
      [CHECKOUT_URL]: () =>
        jsonResponse({
          ...makeCheckout(['PENDING_PAYMENT', 'PENDING_PAYMENT']),
          expiresAt: '2026-01-01T09:42:00.000Z',
        }),
      [STALLS_URL]: serveStalls,
    });

    renderApp(`/checkouts/${CHECKOUT_ID}`);

    expect(await screen.findByText(/Not paid in time\./)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it('stops asking for payment once the orders are paid', async () => {
    mockFetch({ [CHECKOUT_URL]: () => jsonResponse(makeCheckout()), [STALLS_URL]: serveStalls });

    renderApp(`/checkouts/${CHECKOUT_ID}`);

    expect(await screen.findByText(/Collect each order/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Payment' })).not.toBeInTheDocument();
  });

  it("links to each order's own tracker", async () => {
    mockFetch({ [CHECKOUT_URL]: () => jsonResponse(makeCheckout()), [STALLS_URL]: serveStalls });

    renderApp(`/checkouts/${CHECKOUT_ID}`);

    const rice = await screen.findByRole('article', { name: 'Ah Kow Chicken Rice' });
    expect(
      within(rice).getByRole('link', { name: 'Details for Ah Kow Chicken Rice' }),
    ).toHaveAttribute('href', `/orders/${ORDER_ID}`);
  });

  it('shows a stall marking its order ready the moment the stream says so', async () => {
    mockFetch({
      [CHECKOUT_URL]: [
        () => jsonResponse(makeCheckout(['PREPARING', 'RECEIVED'])),
        () => jsonResponse(makeCheckout(['PREPARING', 'READY'])),
      ],
      [STALLS_URL]: serveStalls,
    });
    renderApp(`/checkouts/${CHECKOUT_ID}`);
    await screen.findByRole('article', { name: 'Katong Laksa' });
    expect(FakeEventSource.latest.url).toBe(`/api/live/streams/checkouts/${CHECKOUT_ID}`);

    act(() =>
      FakeEventSource.latest.sendChange({
        orderId: 'laksa-order',
        stallId: LAKSA_STALL_ID,
        status: 'READY',
      }),
    );

    expect(await screen.findByText('1 of 2 ready to collect')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Katong Laksa' })).toHaveTextContent(
      'Ready! Collect at #01-42',
    );
  });

  it('falls back to asking every few seconds while the stream is down', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    FakeEventSource.autoOpen = false;
    mockFetch({
      [CHECKOUT_URL]: [
        () => jsonResponse(makeCheckout(['PREPARING', 'RECEIVED'])),
        () => jsonResponse(makeCheckout(['PREPARING', 'READY'])),
      ],
      [STALLS_URL]: serveStalls,
    });
    renderApp(`/checkouts/${CHECKOUT_ID}`);
    await screen.findByRole('article', { name: 'Katong Laksa' });

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);

    expect(await screen.findByText('1 of 2 ready to collect')).toBeInTheDocument();
  });

  it("shows a cancelled order's refund on its way, then done", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // The laksa stall cancelled its order after the customer paid.
    const withRefund = (status: 'PENDING' | 'REFUNDED') => {
      const checkout = makeCheckout(['PREPARING', 'CANCELLED']);
      checkout.orders[1]!.refund = {
        status,
        amountCents: 650,
        refundedAt: status === 'REFUNDED' ? '2026-12-07T04:20:00.000Z' : null,
      };
      return checkout;
    };
    mockFetch({
      [CHECKOUT_URL]: [
        () => jsonResponse(withRefund('PENDING')),
        () => jsonResponse(withRefund('REFUNDED')),
      ],
      [STALLS_URL]: serveStalls,
    });
    renderApp(`/checkouts/${CHECKOUT_ID}`);

    const laksa = await screen.findByRole('article', { name: 'Katong Laksa' });
    expect(laksa).toHaveTextContent('Refund of S$6.50 on its way');

    // A refund isn't announced on the live stream: it's polled for, often.
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(
      await within(screen.getByRole('article', { name: 'Katong Laksa' })).findByText(
        'S$6.50 refunded',
      ),
    ).toBeInTheDocument();
  });

  it('only asks every 30 seconds while the stream is up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = mockFetch({
      [CHECKOUT_URL]: () => jsonResponse(makeCheckout(['PREPARING', 'RECEIVED'])),
      [STALLS_URL]: serveStalls,
    });
    renderApp(`/checkouts/${CHECKOUT_ID}`);
    await screen.findByRole('article', { name: 'Katong Laksa' });
    const checkoutFetches = () => fetch.mock.calls.filter(([url]) => url === CHECKOUT_URL).length;

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(checkoutFetches()).toBe(1);

    await vi.advanceTimersByTimeAsync(LIVE_POLL_INTERVAL_MS - POLL_INTERVAL_MS);
    expect(checkoutFetches()).toBe(2);
  });

  it('stops listening once every order is collected or cancelled', async () => {
    mockFetch({
      [CHECKOUT_URL]: [
        () => jsonResponse(makeCheckout(['READY', 'READY'])),
        () => jsonResponse(makeCheckout(['COLLECTED', 'COLLECTED'])),
      ],
      [STALLS_URL]: serveStalls,
    });
    renderApp(`/checkouts/${CHECKOUT_ID}`);
    await screen.findByText('2 of 2 ready to collect');
    const stream = FakeEventSource.latest;

    act(() => stream.sendChange({ orderId: 'x', stallId: LAKSA_STALL_ID, status: 'COLLECTED' }));

    await screen.findAllByText('Collected');
    expect(stream.closed).toBe(true);
    expect(FakeEventSource.instances.filter((s) => !s.closed)).toHaveLength(0);
  });

  it('stops asking once every order is collected or cancelled', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const fetch = mockFetch({
      [CHECKOUT_URL]: () => jsonResponse(makeCheckout(['COLLECTED', 'CANCELLED'])),
      [STALLS_URL]: serveStalls,
    });
    renderApp(`/checkouts/${CHECKOUT_ID}`);
    await screen.findByRole('article', { name: 'Katong Laksa' });

    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);

    expect(fetch.mock.calls.filter(([url]) => url === CHECKOUT_URL)).toHaveLength(1);
    expect(screen.queryByText(/updates by itself/)).not.toBeInTheDocument();
  });

  it('warns when updates stop arriving, but keeps showing the orders', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockFetch({
      [CHECKOUT_URL]: [
        () => jsonResponse(makeCheckout()),
        () => Promise.reject(new TypeError('Failed to fetch')),
      ],
      [STALLS_URL]: serveStalls,
    });
    renderApp(`/checkouts/${CHECKOUT_ID}`);
    await screen.findByRole('article', { name: 'Katong Laksa' });

    await vi.advanceTimersByTimeAsync(LIVE_POLL_INTERVAL_MS);

    expect(await screen.findByRole('alert')).toHaveTextContent('Connection lost');
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('still shows the orders when menu-service is down', async () => {
    mockFetch({
      [CHECKOUT_URL]: () => jsonResponse(makeCheckout()),
      [STALLS_URL]: () => jsonResponse({}, 500),
    });

    renderApp(`/checkouts/${CHECKOUT_ID}`);

    expect(await screen.findByText('A002')).toBeInTheDocument();
    expect(screen.getAllByRole('article', { name: 'Stall' })).toHaveLength(2);
  });

  it('says so when the checkout does not exist', async () => {
    mockFetch({
      [CHECKOUT_URL]: () => jsonResponse({ message: 'Checkout not found' }, 404),
      [STALLS_URL]: serveStalls,
    });

    renderApp(`/checkouts/${CHECKOUT_ID}`);

    expect(await screen.findByRole('heading', { name: 'Orders not found' })).toBeInTheDocument();
  });
});
