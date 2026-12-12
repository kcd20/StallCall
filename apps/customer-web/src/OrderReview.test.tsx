import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Stall } from './api.ts';
import {
  CHECKOUT_ID,
  LAKSA_STALL_ID,
  makeCart,
  makeCheckout,
  makeDish,
  makePayment,
  makeStall,
  STALL_ID,
} from './fixtures.ts';
import { recentCheckouts } from './recent-checkouts.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALLS_URL = '/api/menu/stalls';
const PLACE_CHECKOUT = 'POST /api/order/checkouts';
const CHECKOUT_URL = `/api/order/checkouts/${CHECKOUT_ID}`;
const START_PAYMENT = 'POST /api/payment/payments';

// The two stalls in makeCart(): chicken rice (S$14.00) and laksa (S$6.50).
function stallSummaries({
  laksaOpen = true,
  laksaPausedUntil = null as string | null,
} = {}): Stall[] {
  const { dishes: _rice, ...rice } = makeStall();
  const { dishes: _laksa, ...laksa } = makeStall({
    id: LAKSA_STALL_ID,
    name: 'Katong Laksa',
    stallNumber: '#01-42',
    avgPrepMinutes: 8,
    isOpen: laksaOpen,
    pausedUntil: laksaPausedUntil,
  });
  return [rice, laksa];
}

const serveStalls = () => jsonResponse({ stalls: stallSummaries() });

function placeOrderButton() {
  return screen.getByRole('button', { name: /^(Continue to payment|Placing order)/ });
}

function stallGroup(name: string) {
  return screen.getByRole('region', { name });
}

async function enterName(name: string) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('Pickup name'), name);
  return user;
}

describe('OrderReview', () => {
  it('shows an empty tray when nothing has been added', () => {
    mockFetch({});

    renderApp('/order');

    expect(screen.getByRole('heading', { name: 'Your tray is empty' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse stalls' })).toHaveAttribute('href', '/');
  });

  it('groups the dishes by stall, with subtotals and a grand total', async () => {
    mockFetch({ [STALLS_URL]: serveStalls });

    renderApp('/order', { cart: makeCart() });

    const rice = await screen.findByRole('region', { name: 'Ah Kow Chicken Rice' });
    expect(
      within(rice)
        .getAllByRole('article')
        .map((a) => a.getAttribute('aria-label')),
    ).toEqual(['Steamed Chicken Rice', 'Oyster Sauce Kailan']);
    expect(rice).toHaveTextContent('#01-05');
    expect(rice).toHaveTextContent('S$14.00');
    expect(stallGroup('Katong Laksa')).toHaveTextContent('S$6.50');
    expect(screen.getByText('2 stalls')).toBeInTheDocument();
    expect(placeOrderButton()).toHaveTextContent('S$20.50');
  });

  it('estimates the wait from the slowest stall', async () => {
    mockFetch({ [STALLS_URL]: serveStalls });

    renderApp('/order', { cart: makeCart() });

    expect(await screen.findByText('Usually ready in about 8 min')).toBeInTheDocument();
  });

  it('changes quantities with the steppers', async () => {
    mockFetch({ [STALLS_URL]: serveStalls });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    await user.click(screen.getByRole('button', { name: 'One more Katong Laksa' }));
    await user.click(screen.getByRole('button', { name: 'One less Steamed Chicken Rice' }));

    expect(placeOrderButton()).toHaveTextContent('S$22.50'); // 4.50 + 5.00 + 2 × 6.50
  });

  it('drops a stall once its last dish is removed, and empties at the end', async () => {
    mockFetch({ [STALLS_URL]: serveStalls });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });
    await screen.findByRole('region', { name: 'Katong Laksa' });

    await user.click(screen.getByRole('button', { name: 'Remove Katong Laksa' }));
    expect(screen.queryByRole('region', { name: 'Katong Laksa' })).not.toBeInTheDocument();
    expect(screen.getByText('1 stall')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove Oyster Sauce Kailan' }));
    await user.click(screen.getByRole('button', { name: 'One less Steamed Chicken Rice' }));
    await user.click(screen.getByRole('button', { name: 'Remove Steamed Chicken Rice' }));

    expect(screen.getByRole('heading', { name: 'Your tray is empty' })).toBeInTheDocument();
  });

  it('asks for a pickup name before placing the order', async () => {
    const fetch = mockFetch({ [STALLS_URL]: serveStalls });
    renderApp('/order', { cart: makeCart() });

    const user = await enterName('   ');
    await user.click(placeOrderButton());

    expect(screen.getByText('Enter a name so the stalls can call you.')).toBeInTheDocument();
    expect(screen.getByLabelText('Pickup name')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('places one checkout with an order per stall, then opens the Pay screen', async () => {
    let sentBody: unknown;
    mockFetch({
      [STALLS_URL]: serveStalls,
      [PLACE_CHECKOUT]: (_url, init) => {
        sentBody = JSON.parse(String(init?.body));
        return jsonResponse(makeCheckout(['PENDING_PAYMENT', 'PENDING_PAYMENT']), 201);
      },
      [CHECKOUT_URL]: () => jsonResponse(makeCheckout(['PENDING_PAYMENT', 'PENDING_PAYMENT'])),
      [START_PAYMENT]: () => jsonResponse(makePayment(), 201),
    });
    renderApp('/order', { cart: makeCart() });

    const user = await enterName('  Mei Ling ');
    await user.click(placeOrderButton());

    expect(await screen.findByRole('heading', { name: 'Pay' })).toBeInTheDocument();
    // Remembered on the device, so the orders can be found again after closing the app.
    expect(recentCheckouts().map((checkout) => checkout.id)).toEqual([CHECKOUT_ID]);
    // Only which dishes and how many: order-service takes names and prices
    // from the menu, and works out the totals.
    expect(sentBody).toEqual({
      customerName: 'Mei Ling',
      orders: [
        {
          stallId: STALL_ID,
          items: [
            { dishId: 'dish-rice', quantity: 2 },
            { dishId: 'dish-kailan', quantity: 1 },
          ],
        },
        {
          stallId: LAKSA_STALL_ID,
          items: [{ dishId: 'dish-laksa', quantity: 1 }],
        },
      ],
    });
  });

  it('empties the tray once the order is placed', async () => {
    mockFetch({
      [STALLS_URL]: serveStalls,
      [PLACE_CHECKOUT]: () => jsonResponse(makeCheckout(), 201),
      [CHECKOUT_URL]: () => jsonResponse(makeCheckout()),
      [START_PAYMENT]: () => jsonResponse(makePayment(), 201),
    });
    renderApp('/order', { cart: makeCart() });

    const user = await enterName('Mei Ling');
    await user.click(placeOrderButton());
    await screen.findByRole('heading', { name: 'Pay' });
    await user.click(screen.getByRole('link', { name: 'Your orders' }));
    await user.click(await screen.findByRole('link', { name: 'Close' }));

    // Back on the stall list, with no order bar.
    await screen.findByRole('heading', { name: 'Maxwell Food Centre' });
    expect(screen.queryByRole('link', { name: /^View order/ })).not.toBeInTheDocument();
    // Nor is the placed order's cart still saved on the device.
    expect(localStorage.getItem('stallcall.cart')).toBeNull();
  });

  it('says exactly what changed when the menu no longer matches the order', async () => {
    mockFetch({
      [STALLS_URL]: serveStalls,
      [PLACE_CHECKOUT]: () =>
        jsonResponse(
          { statusCode: 409, error: 'Conflict', message: 'Katong Laksa is no longer available' },
          409,
        ),
    });
    renderApp('/order', { cart: makeCart() });

    const user = await enterName('Mei Ling');
    await user.click(placeOrderButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Katong Laksa is no longer available. Update your order and try again.',
    );
    // The cart is kept, so the customer can remove that dish and order the rest.
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(placeOrderButton()).toBeEnabled();
  });

  it('keeps the order and explains when placing it fails', async () => {
    mockFetch({
      [STALLS_URL]: serveStalls,
      [PLACE_CHECKOUT]: () => jsonResponse({ message: 'boom' }, 500),
    });
    renderApp('/order', { cart: makeCart() });

    const user = await enterName('Mei Ling');
    await user.click(placeOrderButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t place your order');
    expect(screen.getAllByRole('article')).toHaveLength(3);
    expect(placeOrderButton()).toBeEnabled();
  });

  it('names a stall that has closed and blocks ordering until its dishes are removed', async () => {
    mockFetch({
      [STALLS_URL]: () => jsonResponse({ stalls: stallSummaries({ laksaOpen: false }) }),
    });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Katong Laksa has closed. Remove its dishes to order the rest.',
    );
    expect(placeOrderButton()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Remove Katong Laksa' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(placeOrderButton()).toBeEnabled();
  });

  it('names a stall that paused new orders and blocks ordering until it is removed', async () => {
    mockFetch({
      [STALLS_URL]: () =>
        jsonResponse({ stalls: stallSummaries({ laksaPausedUntil: '2099-01-01T04:45:00.000Z' }) }),
    });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Katong Laksa has paused new orders until 12:45 pm. Remove its dishes, or try again then.',
    );
    expect(screen.getByRole('region', { name: 'Katong Laksa' })).toHaveTextContent(
      'Paused till 12:45 pm',
    );
    expect(placeOrderButton()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Remove Katong Laksa' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(placeOrderButton()).toBeEnabled();
  });

  it("links back to each stall's menu to add more", async () => {
    mockFetch({ [STALLS_URL]: serveStalls });

    renderApp('/order', { cart: makeCart() });

    const laksa = await screen.findByRole('region', { name: 'Katong Laksa' });
    expect(
      within(laksa).getByRole('link', { name: '+ Add more from Katong Laksa' }),
    ).toHaveAttribute('href', `/stalls/${LAKSA_STALL_ID}`);
  });

  it('brings prices up to date with the menus and says what changed', async () => {
    mockFetch({
      [STALLS_URL]: serveStalls,
      [`${STALLS_URL}/${STALL_ID}`]: () =>
        jsonResponse(
          makeStall({
            dishes: [
              makeDish({ id: 'dish-rice', name: 'Steamed Chicken Rice', priceCents: 450 }),
              makeDish({ id: 'dish-kailan', name: 'Oyster Sauce Kailan', priceCents: 500 }),
            ],
          }),
        ),
      [`${STALLS_URL}/${LAKSA_STALL_ID}`]: () =>
        jsonResponse(
          makeStall({
            id: LAKSA_STALL_ID,
            name: 'Katong Laksa',
            dishes: [makeDish({ id: 'dish-laksa', name: 'Katong Laksa', priceCents: 700 })],
          }),
        ),
    });

    renderApp('/order', { cart: makeCart() });

    expect(
      await screen.findByText(
        'Prices have changed since you added this dish: Katong Laksa is now S$7.00 (was S$6.50).',
      ),
    ).toBeInTheDocument();
    expect(stallGroup('Katong Laksa')).toHaveTextContent('S$7.00');
    expect(placeOrderButton()).toHaveTextContent('S$21.00'); // 14.00 + 7.00
  });

  it("keeps the cart's prices when a menu can't be fetched", async () => {
    mockFetch({
      [STALLS_URL]: serveStalls,
      [`${STALLS_URL}/${STALL_ID}`]: () => jsonResponse({ message: 'down' }, 500),
      [`${STALLS_URL}/${LAKSA_STALL_ID}`]: () => jsonResponse({ message: 'down' }, 500),
    });

    renderApp('/order', { cart: makeCart() });

    await screen.findByRole('region', { name: 'Ah Kow Chicken Rice' });
    expect(placeOrderButton()).toHaveTextContent('S$20.50');
    expect(screen.queryByText(/Prices have changed/)).not.toBeInTheDocument();
  });

  it('marks dishes that are sold out or gone and blocks ordering until they are removed', async () => {
    mockFetch({
      [STALLS_URL]: serveStalls,
      [`${STALLS_URL}/${STALL_ID}`]: () =>
        jsonResponse(
          makeStall({
            // Kailan has been taken off the menu.
            dishes: [makeDish({ id: 'dish-rice', name: 'Steamed Chicken Rice', priceCents: 450 })],
          }),
        ),
      [`${STALLS_URL}/${LAKSA_STALL_ID}`]: () =>
        jsonResponse(
          makeStall({
            id: LAKSA_STALL_ID,
            name: 'Katong Laksa',
            dishes: [
              makeDish({
                id: 'dish-laksa',
                name: 'Katong Laksa',
                priceCents: 650,
                isAvailable: false,
              }),
            ],
          }),
        ),
    });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Katong Laksa and Oyster Sauce Kailan are no longer available. Remove them to order the rest.',
    );
    const laksa = screen.getByRole('article', { name: 'Katong Laksa' });
    expect(laksa).toHaveTextContent('No longer available');
    expect(within(laksa).getByRole('button', { name: 'One more Katong Laksa' })).toBeDisabled();
    expect(placeOrderButton()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Remove Katong Laksa' }));
    await user.click(screen.getByRole('button', { name: 'Remove Oyster Sauce Kailan' }));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(placeOrderButton()).toBeEnabled();
    expect(placeOrderButton()).toHaveTextContent('S$9.00');
  });
});
