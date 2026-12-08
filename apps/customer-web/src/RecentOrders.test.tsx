import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Checkout } from './api.ts';
import { CHECKOUT_ID, makeCheckout } from './fixtures.ts';
import { recentCheckouts, rememberCheckout } from './recent-checkouts.ts';
import { checkoutSummary } from './RecentOrders.tsx';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const CHECKOUT_URL = `/api/order/checkouts/${CHECKOUT_ID}`;
const STALLS_URL = '/api/menu/stalls';
const noStalls = () => jsonResponse({ stalls: [] });

function serve(checkout: Checkout | (() => Response)) {
  return mockFetch({
    [STALLS_URL]: noStalls,
    [CHECKOUT_URL]: typeof checkout === 'function' ? checkout : () => jsonResponse(checkout),
  });
}

describe('Your orders, on the stall list', () => {
  it('links back to orders placed on this device that are still in progress', async () => {
    rememberCheckout(CHECKOUT_ID);
    serve(makeCheckout(['PREPARING', 'RECEIVED']));

    renderApp('/');

    const recent = await screen.findByRole('region', { name: 'Your orders' });
    const link = within(recent).getByRole('link');
    expect(link).toHaveTextContent('A001 · A002Being prepared');
    expect(link).toHaveAttribute('href', `/checkouts/${CHECKOUT_ID}`);
  });

  it('reminds the customer to pay, and by when', async () => {
    rememberCheckout(CHECKOUT_ID);
    serve(makeCheckout(['PENDING_PAYMENT', 'PENDING_PAYMENT']));

    renderApp('/');

    expect(await screen.findByRole('link', { name: /A001 · A002/ })).toHaveTextContent(
      'Not paid yet · Pay by 5:42 pm',
    );
  });

  it('shows nothing when nothing was ordered on this device', async () => {
    const fetch = serve(makeCheckout());

    renderApp('/');
    await screen.findByText('No stalls yet');

    expect(screen.queryByRole('region', { name: 'Your orders' })).not.toBeInTheDocument();
    expect(fetch.mock.calls.some(([url]) => url === CHECKOUT_URL)).toBe(false);
  });

  it.each([
    ['collected and cancelled', makeCheckout(['COLLECTED', 'CANCELLED'])],
    [
      'not paid in time',
      {
        ...makeCheckout(['PENDING_PAYMENT', 'PENDING_PAYMENT']),
        expiresAt: '2026-01-01T00:00:00.000Z',
      },
    ],
  ])('leaves out orders that are %s', async (_label, checkout) => {
    rememberCheckout(CHECKOUT_ID);
    const fetch = serve(checkout);

    renderApp('/');
    await screen.findByText('No stalls yet');
    await waitForCheckoutFetch(fetch);

    expect(screen.queryByRole('region', { name: 'Your orders' })).not.toBeInTheDocument();
  });

  it('forgets an order that order-service no longer knows', async () => {
    rememberCheckout(CHECKOUT_ID);
    serve(() => jsonResponse({ message: 'Checkout not found' }, 404));

    renderApp('/');
    await screen.findByText('No stalls yet');

    await expect.poll(() => recentCheckouts().length).toBe(0);
  });
});

describe('checkoutSummary', () => {
  const now = Date.parse('2026-12-08T04:00:00.000Z');

  it.each([
    [['RECEIVED', 'RECEIVED'], 'Sent to the stall'],
    [['RECEIVED', 'PREPARING'], 'Being prepared'],
    [['READY', 'PREPARING'], '1 of 2 ready'],
    [['READY', 'READY'], 'Ready to collect'],
    [['READY', 'COLLECTED'], '1 of 2 ready'],
    [['COLLECTED', 'COLLECTED'], null],
  ] as const)('%j → %s', (statuses, summary) => {
    expect(checkoutSummary(makeCheckout([...statuses]), now)).toBe(summary);
  });
});

// Waits until the remembered checkout has been asked for.
async function waitForCheckoutFetch(fetch: ReturnType<typeof mockFetch>) {
  await expect.poll(() => fetch.mock.calls.some(([url]) => url === CHECKOUT_URL)).toBe(true);
}
