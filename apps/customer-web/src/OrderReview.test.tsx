import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { makeCart, makeOrder, makeStall, ORDER_ID, STALL_ID } from './fixtures.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALL_URL = `/api/menu/stalls/${STALL_ID}`;
const PLACE_ORDER = 'POST /api/order/orders';
const ORDER_URL = `/api/order/orders/${ORDER_ID}`;

function placeOrderButton() {
  return screen.getByRole('button', { name: /^(Place order|Placing order)/ });
}

describe('OrderReview', () => {
  it('shows an empty tray when nothing has been added', () => {
    mockFetch({});

    renderApp('/order');

    expect(screen.getByRole('heading', { name: 'Your tray is empty' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Browse stalls' })).toHaveAttribute('href', '/');
  });

  it('lists the items with line totals and the order total', async () => {
    mockFetch({ [STALL_URL]: () => jsonResponse(makeStall()) });

    renderApp('/order', { cart: makeCart() });

    expect(await screen.findByText('Ah Kow Chicken Rice · #01-05')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Steamed Chicken Rice' })).toHaveTextContent(
      'S$9.00',
    );
    expect(placeOrderButton()).toHaveTextContent('S$14.00');
    expect(screen.getByText('Usually ready in about 5 min')).toBeInTheDocument();
  });

  it('changes quantities with the steppers', async () => {
    mockFetch({ [STALL_URL]: () => jsonResponse(makeStall()) });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    await user.click(screen.getByRole('button', { name: 'One more Oyster Sauce Kailan' }));
    await user.click(screen.getByRole('button', { name: 'One less Steamed Chicken Rice' }));

    expect(screen.getByRole('article', { name: 'Oyster Sauce Kailan' })).toHaveTextContent(
      'S$10.00',
    );
    expect(placeOrderButton()).toHaveTextContent('S$14.50'); // 1 × 4.50 + 2 × 5.00
  });

  it('removes a dish at 0, and shows the empty tray once nothing is left', async () => {
    mockFetch({ [STALL_URL]: () => jsonResponse(makeStall()) });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    await user.click(screen.getByRole('button', { name: 'Remove Oyster Sauce Kailan' }));
    expect(screen.queryByRole('article', { name: 'Oyster Sauce Kailan' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'One less Steamed Chicken Rice' }));
    await user.click(screen.getByRole('button', { name: 'Remove Steamed Chicken Rice' }));

    expect(screen.getByRole('heading', { name: 'Your tray is empty' })).toBeInTheDocument();
  });

  it('asks for a pickup name before placing the order', async () => {
    const fetch = mockFetch({ [STALL_URL]: () => jsonResponse(makeStall()) });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    await user.type(screen.getByLabelText('Pickup name'), '   ');
    await user.click(placeOrderButton());

    expect(screen.getByText('Enter a name so the stall can call you.')).toBeInTheDocument();
    expect(screen.getByLabelText('Pickup name')).toHaveAttribute('aria-invalid', 'true');
    expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('places the order and opens its tracker', async () => {
    let sentBody: unknown;
    mockFetch({
      [STALL_URL]: () => jsonResponse(makeStall()),
      [PLACE_ORDER]: (_url, init) => {
        sentBody = JSON.parse(String(init?.body));
        return jsonResponse(makeOrder({ status: 'PENDING_PAYMENT' }), 201);
      },
      [ORDER_URL]: () => jsonResponse(makeOrder({ status: 'PENDING_PAYMENT' })),
    });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    await user.type(screen.getByLabelText('Pickup name'), '  Mei Ling ');
    await user.click(placeOrderButton());

    expect(await screen.findByText('A001')).toBeInTheDocument();
    // Prices go as cents; the total is left for the server to work out.
    expect(sentBody).toEqual({
      stallId: STALL_ID,
      customerName: 'Mei Ling',
      items: [
        { dishId: 'dish-rice', dishName: 'Steamed Chicken Rice', unitPriceCents: 450, quantity: 2 },
        {
          dishId: 'dish-kailan',
          dishName: 'Oyster Sauce Kailan',
          unitPriceCents: 500,
          quantity: 1,
        },
      ],
    });
  });

  it('empties the tray once the order is placed', async () => {
    const { dishes, ...summary } = makeStall();
    mockFetch({
      '/api/menu/stalls': () => jsonResponse({ stalls: [summary] }),
      [STALL_URL]: () => jsonResponse({ ...summary, dishes }),
      [PLACE_ORDER]: () => jsonResponse(makeOrder(), 201),
      [ORDER_URL]: () => jsonResponse(makeOrder()),
    });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    await user.type(screen.getByLabelText('Pickup name'), 'Mei Ling');
    await user.click(placeOrderButton());
    await screen.findByText('A001');
    await user.click(screen.getByRole('link', { name: 'Close' }));
    await user.click(await screen.findByRole('link', { name: /Ah Kow Chicken Rice/ }));

    await screen.findByRole('heading', { name: 'Ah Kow Chicken Rice' });
    expect(screen.queryByRole('link', { name: /^View order/ })).not.toBeInTheDocument();
  });

  it('keeps the order and explains when placing it fails', async () => {
    mockFetch({
      [STALL_URL]: () => jsonResponse(makeStall()),
      [PLACE_ORDER]: () => jsonResponse({ message: 'boom' }, 500),
    });
    const user = userEvent.setup();
    renderApp('/order', { cart: makeCart() });

    await user.type(screen.getByLabelText('Pickup name'), 'Mei Ling');
    await user.click(placeOrderButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t place your order');
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(placeOrderButton()).toBeEnabled();
  });

  it('does not let customers order from a stall that has closed', async () => {
    mockFetch({ [STALL_URL]: () => jsonResponse(makeStall({ isOpen: false })) });

    renderApp('/order', { cart: makeCart() });

    expect(await screen.findByRole('alert')).toHaveTextContent('has closed');
    expect(placeOrderButton()).toBeDisabled();
  });

  it('links back to the stall to add more', async () => {
    mockFetch({ [STALL_URL]: () => jsonResponse(makeStall()) });

    renderApp('/order', { cart: makeCart() });

    const items = screen.getByRole('region', { name: 'Items' });
    expect(
      await within(items).findByRole('link', { name: '+ Add more from Ah Kow Chicken Rice' }),
    ).toHaveAttribute('href', `/stalls/${STALL_ID}`);
  });
});
