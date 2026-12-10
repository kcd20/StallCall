import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { Order } from './api.ts';
import { makeOrder, makeStall, STALL_ID } from './fixtures.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALL_URL = `/api/menu/stalls/${STALL_ID}`;
const ORDERS_URL = `/api/order/stalls/${STALL_ID}/orders`;
const BOARD = `/stalls/${STALL_ID}`;
const ORDER_ID = '6f1c2a4e-0000-4000-8000-0000000000f1';
const PATCH = `PATCH /api/order/orders/${ORDER_ID}/status`;

const column = (name: string) => screen.getByRole('region', { name });

// Serves the board with one order, and a PATCH that answers as the server
// would. Later fetches of the list return the order as changed.
function serveOrder(order: Order, patch?: (to: string) => Response) {
  let current = order;
  const sent: string[] = [];
  const fetch = mockFetch({
    [STALL_URL]: () => jsonResponse(makeStall()),
    [ORDERS_URL]: () => jsonResponse({ orders: [current] }),
    [PATCH]: (_url, init) => {
      const { status } = JSON.parse(String(init?.body)) as { status: Order['status'] };
      sent.push(status);
      if (patch) return patch(status);
      current = { ...current, status };
      return jsonResponse(current);
    },
  });
  return { fetch, sent };
}

const order = (status: Order['status']) => makeOrder({ id: ORDER_ID, orderNumber: 'A002', status });

describe('moving orders along', () => {
  it.each([
    ['RECEIVED', 'Start', 'PREPARING', 'Preparing'],
    ['PREPARING', 'Mark ready', 'READY', 'Ready'],
  ] as const)('%s: "%s" moves it to %s', async (from, button, to, columnName) => {
    const { sent } = serveOrder(order(from));
    const user = userEvent.setup();
    renderApp(BOARD);

    await user.click(await screen.findByRole('button', { name: `${button} order A002` }));

    expect(sent).toEqual([to]);
    expect(await within(column(columnName)).findByRole('article')).toHaveAccessibleName(
      'Order A002',
    );
  });

  it('takes a collected order off the board', async () => {
    serveOrder(order('READY'));
    const user = userEvent.setup();
    renderApp(BOARD);

    await user.click(await screen.findByRole('button', { name: 'Collected order A002' }));

    expect(await within(column('Ready')).findByText('Nothing to collect')).toBeInTheDocument();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });

  it('asks before cancelling, and Keep leaves the order alone', async () => {
    const { sent } = serveOrder(order('RECEIVED'));
    const user = userEvent.setup();
    renderApp(BOARD);

    await user.click(await screen.findByRole('button', { name: 'Cancel order A002' }));
    expect(screen.getByRole('group', { name: 'Cancel order A002?' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep' }));

    expect(sent).toEqual([]);
    expect(screen.getByRole('button', { name: 'Start order A002' })).toBeInTheDocument();
  });

  it('cancels once confirmed', async () => {
    const { sent } = serveOrder(order('RECEIVED'));
    const user = userEvent.setup();
    renderApp(BOARD);

    await user.click(await screen.findByRole('button', { name: 'Cancel order A002' }));
    // The stall is told the customer gets their money back.
    expect(screen.getByRole('group', { name: 'Cancel order A002?' })).toHaveTextContent(
      'S$14.00 goes back to the customer.',
    );
    await user.click(screen.getByRole('button', { name: 'Yes, cancel' }));

    expect(sent).toEqual(['CANCELLED']);
    expect(await within(column('New')).findByText('No orders yet')).toBeInTheDocument();
  });

  it('offers no Cancel once cooking has started', async () => {
    serveOrder(order('PREPARING'));

    renderApp(BOARD);

    await screen.findByRole('button', { name: 'Mark ready order A002' });
    expect(screen.queryByRole('button', { name: /^Cancel/ })).not.toBeInTheDocument();
  });

  it('explains a clash with another tablet and shows the latest state', async () => {
    let current = order('RECEIVED');
    mockFetch({
      [STALL_URL]: () => jsonResponse(makeStall()),
      [ORDERS_URL]: () => jsonResponse({ orders: [current] }),
      [PATCH]: () => {
        // Someone else started it first.
        current = { ...current, status: 'PREPARING' };
        return jsonResponse({ statusCode: 409, error: 'Conflict', message: 'changed' }, 409);
      },
    });
    const user = userEvent.setup();
    renderApp(BOARD);

    await user.click(await screen.findByRole('button', { name: 'Start order A002' }));

    expect(await within(column('Preparing')).findByRole('article')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'A002 was just updated on another device.',
    );
  });

  it('keeps the order where it was when saving fails', async () => {
    serveOrder(order('RECEIVED'), () => jsonResponse({}, 500));
    const user = userEvent.setup();
    renderApp(BOARD);

    await user.click(await screen.findByRole('button', { name: 'Start order A002' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save');
    expect(within(column('New')).getByRole('article')).toHaveAccessibleName('Order A002');
    expect(screen.getByRole('button', { name: 'Start order A002' })).toBeEnabled();
  });
});
