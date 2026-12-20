import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { StallDetail } from './api.ts';
import { LAKSA_STALL_ID, makeDish, makeStall, STALL_ID } from './fixtures.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALL_URL = `/api/menu/stalls/${STALL_ID}`;

function serveStall(stall: StallDetail) {
  return mockFetch({ [STALL_URL]: () => jsonResponse(stall) });
}

// The bar at the bottom that sums up the order and opens it.
function orderBar() {
  return screen.queryByRole('link', { name: /^View order/ });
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

    expect(orderBar()).toHaveAccessibleName('View order, 2 items, S$9.50');
    expect(orderBar()).toHaveAttribute('href', '/order');
  });

  it('keeps the order when the app is closed and opened again', async () => {
    serveStall(makeStall());
    const user = userEvent.setup();
    const { unmount } = renderApp(`/stalls/${STALL_ID}`);
    await user.click(await screen.findByRole('button', { name: 'Add Steamed Chicken Rice' }));
    await user.click(screen.getByRole('button', { name: 'Add Oyster Sauce Kailan' }));

    // Closed, then opened again: a fresh app, with only what the device saved.
    unmount();
    renderApp(`/stalls/${STALL_ID}`);

    expect(await screen.findByRole('link', { name: /^View order/ })).toHaveAccessibleName(
      'View order, 2 items, S$9.50',
    );
  });

  it('turns + into a stepper showing the quantity once a dish is in the order', async () => {
    serveStall(makeStall());
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}`);

    await user.click(await screen.findByRole('button', { name: 'Add Steamed Chicken Rice' }));
    await user.click(screen.getByRole('button', { name: 'One more Steamed Chicken Rice' }));

    const rice = screen.getByRole('article', { name: 'Steamed Chicken Rice' });
    expect(rice).toHaveTextContent('2');
    expect(
      within(rice).getByRole('button', { name: 'One less Steamed Chicken Rice' }),
    ).toBeInTheDocument();
    expect(orderBar()).toHaveAccessibleName('View order, 2 items, S$9.00');
  });

  it('steps the quantity back down, and removes the dish at 0', async () => {
    serveStall(makeStall());
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}`);
    await user.click(await screen.findByRole('button', { name: 'Add Steamed Chicken Rice' }));
    await user.click(screen.getByRole('button', { name: 'One more Steamed Chicken Rice' }));

    await user.click(screen.getByRole('button', { name: 'One less Steamed Chicken Rice' }));
    expect(orderBar()).toHaveAccessibleName(/1 item,/);

    await user.click(screen.getByRole('button', { name: 'Remove Steamed Chicken Rice' }));
    expect(screen.getByRole('button', { name: 'Add Steamed Chicken Rice' })).toBeInTheDocument();
    expect(orderBar()).not.toBeInTheDocument();
  });

  it('shows no order bar until something is added', async () => {
    serveStall(makeStall());

    renderApp(`/stalls/${STALL_ID}`);

    await screen.findByRole('heading', { name: 'Ah Kow Chicken Rice' });
    expect(orderBar()).not.toBeInTheDocument();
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

  it('lets customers browse a paused stall but not order, and says when it reopens', async () => {
    serveStall(makeStall({ pausedUntil: '2099-01-01T04:45:00.000Z' }));

    renderApp(`/stalls/${STALL_ID}`);

    expect(await screen.findByText('Paused till 12:45 pm')).toBeInTheDocument();
    expect(screen.getByText(/You can order again from 12:45 pm/)).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Steamed Chicken Rice' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Add/ })).not.toBeInTheDocument();
  });

  it('shows the wait with the queue, and how many orders are ahead', async () => {
    mockFetch({
      [STALL_URL]: () => jsonResponse(makeStall({ avgPrepMinutes: 5 })),
      '/api/order/queues': () =>
        jsonResponse({ queues: [{ stallId: STALL_ID, ordersInQueue: 4 }] }),
    });

    renderApp(`/stalls/${STALL_ID}`);

    expect(await screen.findByText('4 orders ahead')).toBeInTheDocument();
    expect(screen.getByText('About 9 minutes')).toBeInTheDocument();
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

    expect(await screen.findByRole('link', { name: /^View order, 1 item,/ })).toBeInTheDocument();
  });

  it('adds dishes from two stalls into one order with a grand total', async () => {
    const { dishes: riceDishes, ...rice } = makeStall();
    const { dishes: laksaDishes, ...laksa } = makeStall({
      id: LAKSA_STALL_ID,
      name: 'Katong Laksa',
      dishes: [makeDish({ name: 'Katong Laksa', priceCents: 650 })],
    });
    mockFetch({
      '/api/menu/stalls': () => jsonResponse({ stalls: [rice, laksa] }),
      [STALL_URL]: () => jsonResponse({ ...rice, dishes: riceDishes }),
      [`/api/menu/stalls/${LAKSA_STALL_ID}`]: () => jsonResponse({ ...laksa, dishes: laksaDishes }),
    });
    const user = userEvent.setup();
    renderApp('/');

    await user.click(await screen.findByRole('link', { name: /Ah Kow Chicken Rice/ }));
    await user.click(await screen.findByRole('button', { name: 'Add Steamed Chicken Rice' }));
    await user.click(screen.getByRole('link', { name: 'Back to stalls' }));
    // The bar shows on the stall list too, so the total stays in view.
    expect(
      await screen.findByRole('link', { name: 'View order, 1 item, S$4.50' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /^Katong Laksa/ }));
    await user.click(await screen.findByRole('button', { name: 'Add Katong Laksa' }));

    expect(orderBar()).toHaveAccessibleName('View order, 2 items, S$11.00');
  });

  it("shows dish pictures, loading menu-service's own through the proxy", async () => {
    serveStall(
      makeStall({
        dishes: [
          makeDish({ name: 'Half Chicken', imageUrl: '/images/dishes/half-chicken.svg' }),
          makeDish({ name: 'Laksa', imageUrl: 'https://cdn.example.com/laksa.jpg' }),
          makeDish({ name: 'Kopi', imageUrl: null }),
        ],
      }),
    );

    renderApp(`/stalls/${STALL_ID}`);

    const picture = (name: string) =>
      screen.getByRole('article', { name }).querySelector('img')?.getAttribute('src');
    await screen.findByRole('article', { name: 'Half Chicken' });
    expect(picture('Half Chicken')).toBe('/api/menu/images/dishes/half-chicken.svg');
    expect(picture('Laksa')).toBe('https://cdn.example.com/laksa.jpg');
    expect(picture('Kopi')).toBeUndefined();
  });

  it('shows no cover photo, only the dishes’ pictures', async () => {
    const halfChicken = makeDish({ name: 'Half Chicken', imageUrl: '/images/dishes/half.jpg' });
    serveStall(makeStall({ imageUrl: '/images/stalls/ah-kow.jpg', dishes: [halfChicken] }));

    renderApp(`/stalls/${STALL_ID}`);
    await screen.findByRole('article', { name: 'Half Chicken' });

    const pictures = [...document.querySelectorAll('img')];
    expect(pictures.map((img) => img.closest('article')?.getAttribute('aria-label'))).toEqual([
      'Half Chicken',
    ]);
  });

  it("shows the stall's picks first, then the rest of the menu", async () => {
    serveStall(
      makeStall({
        dishes: [
          makeDish({ name: 'Half Chicken' }),
          makeDish({ name: 'Steamed Chicken Rice', isFeatured: true }),
          makeDish({ name: 'Oyster Sauce Kailan' }),
        ],
      }),
    );

    renderApp(`/stalls/${STALL_ID}`);

    const picks = await screen.findByRole('list', { name: 'Stall’s picks' });
    expect(
      within(picks)
        .getAllByRole('article')
        .map((dish) => dish.ariaLabel),
    ).toEqual(['Steamed Chicken Rice']);
    const more = screen.getByRole('list', { name: 'Everything else' });
    expect(
      within(more)
        .getAllByRole('article')
        .map((dish) => dish.ariaLabel),
    ).toEqual(['Half Chicken', 'Oyster Sauce Kailan']);
  });

  it('shows one menu when the stall has no picks', async () => {
    serveStall(makeStall());

    renderApp(`/stalls/${STALL_ID}`);

    const menu = await screen.findByRole('list', { name: 'Menu' });
    expect(within(menu).getAllByRole('article')).toHaveLength(2);
    expect(screen.queryByRole('list', { name: 'Stall’s picks' })).not.toBeInTheDocument();
  });

  it('keeps the + button usable on a dish with a picture', async () => {
    serveStall(
      makeStall({
        dishes: [makeDish({ name: 'Half Chicken', imageUrl: '/images/dishes/half-chicken.svg' })],
      }),
    );
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}`);

    await user.click(await screen.findByRole('button', { name: 'Add Half Chicken' }));

    expect(screen.getByRole('button', { name: 'One more Half Chicken' })).toBeInTheDocument();
  });
});
