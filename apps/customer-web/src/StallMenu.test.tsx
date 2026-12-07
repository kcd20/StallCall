import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Dish, StallDetail } from './api.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALL_ID = '6f1c2a4e-0000-4000-8000-000000000001';
const STALL_URL = `/api/menu/stalls/${STALL_ID}`;

function makeDish(overrides: Partial<Dish>): Dish {
  return {
    id: crypto.randomUUID(),
    name: 'Steamed Chicken Rice',
    description: 'Poached chicken, fragrant rice, chilli and ginger',
    priceCents: 450,
    isAvailable: true,
    imageUrl: null,
    ...overrides,
  };
}

function makeStall(overrides: Partial<StallDetail> = {}): StallDetail {
  return {
    id: STALL_ID,
    name: 'Ah Kow Chicken Rice',
    stallNumber: '#01-05',
    hawkerCentre: 'Maxwell Food Centre',
    cuisine: 'Chicken Rice',
    isOpen: true,
    avgPrepMinutes: 5,
    dishes: [
      makeDish({ name: 'Steamed Chicken Rice', priceCents: 450 }),
      makeDish({ name: 'Oyster Sauce Kailan', description: '', priceCents: 500 }),
    ],
    ...overrides,
  };
}

function serveStall(stall: StallDetail) {
  return mockFetch({ [STALL_URL]: () => jsonResponse(stall) });
}

// The polite live region that sums up the order.
function orderSummary() {
  return screen.queryByText(/in your order/);
}

describe('StallMenu', () => {
  it('shows the stall and its dishes with prices', async () => {
    serveStall(makeStall());

    renderApp(`/stalls/${STALL_ID}`);

    expect(await screen.findByRole('heading', { name: 'Ah Kow Chicken Rice' })).toBeInTheDocument();
    expect(screen.getByText('#01-05 · Chicken Rice')).toBeInTheDocument();
    expect(screen.getByText('About 5 minutes')).toBeInTheDocument();
    const rice = screen.getByRole('article', { name: 'Steamed Chicken Rice' });
    expect(rice).toHaveTextContent('Poached chicken, fragrant rice');
    expect(rice).toHaveTextContent('S$4.50');
  });

  it('adds dishes to the order and shows the count and total', async () => {
    serveStall(makeStall());
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}`);

    await user.click(await screen.findByRole('button', { name: 'Add Steamed Chicken Rice' }));
    await user.click(screen.getByRole('button', { name: 'Add Oyster Sauce Kailan' }));

    expect(orderSummary()).toHaveTextContent('2 items in your order');
    expect(orderSummary()?.parentElement).toHaveTextContent('S$9.50');
  });

  it('shows the quantity on the button once a dish is in the order', async () => {
    serveStall(makeStall());
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}`);

    await user.click(await screen.findByRole('button', { name: 'Add Steamed Chicken Rice' }));
    await user.click(
      screen.getByRole('button', { name: 'Add another Steamed Chicken Rice, 1 in order' }),
    );

    const rice = screen.getByRole('article', { name: 'Steamed Chicken Rice' });
    expect(within(rice).getByRole('button')).toHaveAccessibleName(
      'Add another Steamed Chicken Rice, 2 in order',
    );
    expect(orderSummary()).toHaveTextContent('2 items in your order');
  });

  it('shows no order bar until something is added', async () => {
    serveStall(makeStall());

    renderApp(`/stalls/${STALL_ID}`);

    await screen.findByRole('heading', { name: 'Ah Kow Chicken Rice' });
    expect(orderSummary()).not.toBeInTheDocument();
  });

  it('marks sold-out dishes and offers no way to add them', async () => {
    serveStall(makeStall({ dishes: [makeDish({ name: 'Braised Egg', isAvailable: false })] }));

    renderApp(`/stalls/${STALL_ID}`);

    const egg = await screen.findByRole('article', { name: 'Braised Egg' });
    expect(egg).toHaveTextContent('Sold out');
    expect(within(egg).queryByRole('button')).not.toBeInTheDocument();
  });

  it('lets customers browse a closed stall but not order', async () => {
    serveStall(makeStall({ isOpen: false }));

    renderApp(`/stalls/${STALL_ID}`);

    expect(await screen.findByText('Closed now')).toBeInTheDocument();
    expect(screen.getByText(/can’t order right now/)).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Steamed Chicken Rice' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Add/ })).not.toBeInTheDocument();
  });

  it('says so when the stall does not exist', async () => {
    mockFetch({ [STALL_URL]: () => jsonResponse({ message: 'Stall not found' }, 404) });

    renderApp(`/stalls/${STALL_ID}`);

    expect(await screen.findByRole('heading', { name: 'Stall not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to stalls' })).toHaveAttribute('href', '/');
  });

  it('shows an error with Retry when the menu cannot load', async () => {
    mockFetch({
      [STALL_URL]: [() => jsonResponse({}, 500), () => jsonResponse(makeStall())],
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}`);

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the menu');
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Ah Kow Chicken Rice' })).toBeInTheDocument();
  });

  it('opens from the stall list and keeps the order when going back and forth', async () => {
    const stall = makeStall();
    const { dishes, ...summary } = stall;
    mockFetch({
      '/api/menu/stalls': () => jsonResponse({ stalls: [summary] }),
      [STALL_URL]: () => jsonResponse({ ...summary, dishes }),
    });
    const user = userEvent.setup();
    renderApp('/');

    await user.click(await screen.findByRole('link', { name: /Ah Kow Chicken Rice/ }));
    await user.click(await screen.findByRole('button', { name: 'Add Steamed Chicken Rice' }));
    await user.click(screen.getByRole('link', { name: 'Back to stalls' }));
    await user.click(await screen.findByRole('link', { name: /Ah Kow Chicken Rice/ }));

    expect(await screen.findByText('1 item in your order')).toBeInTheDocument();
  });
});
