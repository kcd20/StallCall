import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { LAKSA_STALL_ID, laksaStall, makeStall, STALL_ID } from './fixtures.ts';
import { getSavedStallId, saveStallId } from './saved-stall.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALLS_URL = '/api/menu/stalls';
const stallUrl = (id: string) => `/api/menu/stalls/${id}`;
const ordersUrl = (id: string) => `/api/order/stalls/${id}/orders`;
const noOrders = () => jsonResponse({ orders: [] });

describe('choosing the stall', () => {
  it('asks which stall the tablet is for on first use', async () => {
    mockFetch({ [STALLS_URL]: () => jsonResponse({ stalls: [makeStall(), laksaStall()] }) });

    renderApp('/');

    expect(
      await screen.findByRole('heading', { name: 'Which stall is this tablet for?' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Katong Laksa/ })).toHaveTextContent(
      '#01-42 · Maxwell Food Centre',
    );
  });

  it('opens the chosen stall and remembers it', async () => {
    mockFetch({
      [STALLS_URL]: () => jsonResponse({ stalls: [makeStall(), laksaStall()] }),
      [stallUrl(LAKSA_STALL_ID)]: () => jsonResponse(laksaStall()),
      [ordersUrl(LAKSA_STALL_ID)]: noOrders,
    });
    const user = userEvent.setup();
    renderApp('/');

    await user.click(await screen.findByRole('button', { name: /Katong Laksa/ }));

    expect(await screen.findByRole('heading', { name: 'Katong Laksa' })).toBeInTheDocument();
    expect(screen.getByText('#01-42 · Maxwell Food Centre')).toBeInTheDocument();
    expect(getSavedStallId()).toBe(LAKSA_STALL_ID);
  });

  it('goes straight to the remembered stall next time', async () => {
    saveStallId(STALL_ID);
    mockFetch({
      [stallUrl(STALL_ID)]: () => jsonResponse(makeStall()),
      [ordersUrl(STALL_ID)]: noOrders,
    });

    renderApp('/');

    expect(await screen.findByRole('heading', { name: 'Ah Kow Chicken Rice' })).toBeInTheDocument();
  });

  it('lets staff switch to another stall', async () => {
    saveStallId(STALL_ID);
    mockFetch({
      [STALLS_URL]: () => jsonResponse({ stalls: [makeStall(), laksaStall()] }),
      [stallUrl(STALL_ID)]: () => jsonResponse(makeStall()),
      [stallUrl(LAKSA_STALL_ID)]: () => jsonResponse(laksaStall()),
      [ordersUrl(STALL_ID)]: noOrders,
      [ordersUrl(LAKSA_STALL_ID)]: noOrders,
    });
    const user = userEvent.setup();
    renderApp('/');

    await user.click(await screen.findByRole('link', { name: 'Switch stall' }));
    await user.click(await screen.findByRole('button', { name: /Katong Laksa/ }));

    expect(await screen.findByRole('heading', { name: 'Katong Laksa' })).toBeInTheDocument();
    expect(getSavedStallId()).toBe(LAKSA_STALL_ID);
  });

  it('forgets a remembered stall that no longer exists', async () => {
    saveStallId(STALL_ID);
    mockFetch({
      [stallUrl(STALL_ID)]: () => jsonResponse({ message: 'Stall not found' }, 404),
      [ordersUrl(STALL_ID)]: noOrders,
    });

    renderApp('/');

    expect(await screen.findByRole('heading', { name: 'Stall not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose stall' })).toHaveAttribute('href', '/choose');
    expect(getSavedStallId()).toBeNull();
  });

  it('shows an error with Retry when the stalls cannot load', async () => {
    mockFetch({
      [STALLS_URL]: [() => jsonResponse({}, 500), () => jsonResponse({ stalls: [makeStall()] })],
    });
    const user = userEvent.setup();
    renderApp('/choose');

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load stalls');
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('button', { name: /Ah Kow/ })).toBeInTheDocument();
  });
});
