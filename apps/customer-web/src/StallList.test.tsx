import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { StallListItem as Stall } from './api.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

function makeStall(overrides: Partial<Stall>): Stall {
  return {
    id: crypto.randomUUID(),
    name: 'Ah Kow Chicken Rice',
    stallNumber: '#01-05',
    hawkerCentre: 'Maxwell Food Centre',
    cuisine: 'Chicken Rice',
    isOpen: true,
    avgPrepMinutes: 5,
    pausedUntil: null,
    photoDishId: null,
    previewDishes: [],
    fromPriceCents: null,
    photoUrl: null,
    ...overrides,
  };
}

const STALLS_URL = '/api/menu/stalls';

describe('StallList', () => {
  it('shows a loading state while stalls are on their way', () => {
    mockFetch({ [STALLS_URL]: () => new Promise(() => {}) }); // never answers

    renderApp('/');

    expect(screen.getByRole('status')).toHaveTextContent('Loading stalls');
  });

  it('asks menu-service for the stalls', async () => {
    const fetch = mockFetch({ [STALLS_URL]: () => jsonResponse({ stalls: [makeStall({})] }) });

    renderApp('/');
    await screen.findByRole('article');

    expect(fetch.mock.calls[0]?.[0]).toBe(STALLS_URL);
  });

  it("shows the stall's photo, loading menu-service's own through the proxy", async () => {
    mockFetch({
      [STALLS_URL]: () =>
        jsonResponse({
          stalls: [
            makeStall({ name: 'Ah Kow', photoUrl: '/images/dishes/rice.jpg' }),
            makeStall({ name: 'Katong', photoUrl: 'https://cdn.example.com/laksa.jpg' }),
            makeStall({ name: 'Kopi Kaki', photoUrl: null }),
          ],
        }),
    });

    renderApp('/');

    const card = (name: string) => screen.getByRole('article', { name });
    const photo = (name: string) => card(name).querySelector('img')?.getAttribute('src');
    await screen.findByRole('article', { name: 'Ah Kow' });
    expect(photo('Ah Kow')).toBe('/api/menu/images/dishes/rice.jpg');
    expect(photo('Katong')).toBe('https://cdn.example.com/laksa.jpg');
    // No photo: the stall's initial instead.
    expect(photo('Kopi Kaki')).toBeUndefined();
    expect(card('Kopi Kaki')).toHaveTextContent(/^K/);
  });

  it("uses a preview dish's photo from a menu-service that sends no stall photo", async () => {
    const older: Partial<Stall> = makeStall({
      name: 'Ah Kow',
      previewDishes: [
        { name: 'Half Chicken', imageUrl: null },
        { name: 'Rice', imageUrl: '/images/dishes/rice.jpg' },
      ],
    });
    delete older.photoUrl;
    delete older.photoDishId;
    mockFetch({ [STALLS_URL]: () => jsonResponse({ stalls: [older] }) });

    renderApp('/');

    const card = await screen.findByRole('article', { name: 'Ah Kow' });
    expect(card.querySelector('img')?.getAttribute('src')).toBe('/api/menu/images/dishes/rice.jpg');
  });

  it('previews what each stall sells, and from what price', async () => {
    mockFetch({
      [STALLS_URL]: () =>
        jsonResponse({
          stalls: [
            makeStall({
              name: 'Ah Kow',
              previewDishes: [
                { name: 'Half Chicken', imageUrl: null },
                { name: 'Steamed Chicken Rice', imageUrl: null },
              ],
              fromPriceCents: 450,
            }),
            makeStall({ name: 'Sold Out Stall' }),
          ],
        }),
    });

    renderApp('/');

    const ahKow = await screen.findByRole('article', { name: 'Ah Kow' });
    expect(ahKow).toHaveTextContent('from S$4.50');
    expect(ahKow).toHaveTextContent('Half Chicken · Steamed Chicken Rice');
    expect(screen.getByRole('article', { name: 'Sold Out Stall' })).not.toHaveTextContent('from');
  });

  it('still shows stalls from a menu-service that sends no menu preview', async () => {
    const older: Partial<Stall> = makeStall({ name: 'Older' });
    delete older.previewDishes;
    delete older.fromPriceCents;
    delete older.photoUrl;
    delete older.photoDishId;
    mockFetch({ [STALLS_URL]: () => jsonResponse({ stalls: [older] }) });

    renderApp('/');

    expect(await screen.findByRole('article', { name: 'Older' })).toBeInTheDocument();
  });

  it('shows each stall with its number, cuisine and typical wait', async () => {
    mockFetch({
      [STALLS_URL]: () =>
        jsonResponse({
          stalls: [
            makeStall({ name: 'Ah Kow Chicken Rice', stallNumber: '#01-05', avgPrepMinutes: 5 }),
            makeStall({ name: 'Katong Laksa', stallNumber: '#01-42', cuisine: 'Laksa' }),
          ],
        }),
    });

    renderApp('/');

    const card = await screen.findByRole('article', { name: 'Ah Kow Chicken Rice' });
    expect(card).toHaveTextContent('#01-05');
    expect(card).toHaveTextContent('Chicken Rice');
    expect(within(card).getByText('About 5 minutes')).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Katong Laksa' })).toHaveTextContent('Laksa');
  });

  it('groups stalls under their hawker centre with an open count', async () => {
    mockFetch({
      [STALLS_URL]: () =>
        jsonResponse({
          stalls: [
            makeStall({ name: 'Open One' }),
            makeStall({ name: 'Closed One', isOpen: false }),
            makeStall({ name: 'Elsewhere', hawkerCentre: 'Old Airport Road' }),
          ],
        }),
    });

    renderApp('/');

    const maxwell = await screen.findByRole('region', { name: 'Maxwell Food Centre' });
    expect(maxwell).toHaveTextContent('1 of 2 stalls open');
    expect(within(maxwell).getAllByRole('article')).toHaveLength(2);
    expect(screen.getByRole('region', { name: 'Old Airport Road' })).toHaveTextContent(
      '1 of 1 stalls open',
    );
  });

  it('marks closed stalls and lists them after the open ones', async () => {
    mockFetch({
      [STALLS_URL]: () =>
        jsonResponse({
          stalls: [
            makeStall({ name: 'Closed Stall', isOpen: false }),
            makeStall({ name: 'Open Stall' }),
          ],
        }),
    });

    renderApp('/');

    await screen.findByRole('article', { name: 'Open Stall' });
    const names = screen.getAllByRole('article').map((card) => card.getAttribute('aria-label'));
    expect(names).toEqual(['Open Stall', 'Closed Stall']);
    const closed = screen.getByRole('article', { name: 'Closed Stall' });
    expect(closed).toHaveTextContent('Closed');
    expect(within(closed).queryByText(/About \d+ minutes?/)).not.toBeInTheDocument();
  });

  it('marks a stall that paused new orders, with when it takes them again', async () => {
    mockFetch({
      [STALLS_URL]: () =>
        jsonResponse({
          stalls: [
            makeStall({ name: 'Busy Stall', pausedUntil: '2099-01-01T04:45:00.000Z' }),
            makeStall({ name: 'Open Stall' }),
          ],
        }),
    });

    renderApp('/');

    await screen.findByRole('article', { name: 'Open Stall' });
    const busy = screen.getByRole('article', { name: 'Busy Stall' });
    expect(busy).toHaveTextContent('Paused till 12:45 pm');
    expect(within(busy).queryByText(/About \d+ minutes?/)).not.toBeInTheDocument();
    // Listed after the stalls taking orders, and not counted as open.
    const names = screen.getAllByRole('article').map((card) => card.getAttribute('aria-label'));
    expect(names).toEqual(['Open Stall', 'Busy Stall']);
    expect(screen.getByText('1 of 2 stalls open')).toBeInTheDocument();
  });

  it("adds a minute per order in each stall's queue to its wait, and flags a long one", async () => {
    const quiet = makeStall({ name: 'Quiet Stall', avgPrepMinutes: 5 });
    const busy = makeStall({ name: 'Busy Stall', avgPrepMinutes: 8 });
    mockFetch({
      [STALLS_URL]: () => jsonResponse({ stalls: [quiet, busy] }),
      '/api/order/queues': () => jsonResponse({ queues: [{ stallId: busy.id, ordersInQueue: 7 }] }),
    });

    renderApp('/');

    const busyCard = await screen.findByRole('article', { name: 'Busy Stall' });
    // 8 minutes to cook, plus 7 orders waiting: 15, which counts as busy.
    expect(await within(busyCard).findByText('About 15 minutes')).toBeInTheDocument();
    expect(busyCard.querySelector('[data-busy]')).toHaveAttribute('data-busy', 'true');
    const quietCard = screen.getByRole('article', { name: 'Quiet Stall' });
    expect(within(quietCard).getByText('About 5 minutes')).toBeInTheDocument();
    expect(quietCard.querySelector('[data-busy]')).toHaveAttribute('data-busy', 'false');
  });

  it('links each stall to its menu', async () => {
    const stall = makeStall({ name: 'Katong Laksa' });
    mockFetch({ [STALLS_URL]: () => jsonResponse({ stalls: [stall] }) });

    renderApp('/');

    const link = await screen.findByRole('link', { name: /Katong Laksa/ });
    expect(link).toHaveAttribute('href', `/stalls/${stall.id}`);
  });

  it('says so when there are no stalls', async () => {
    mockFetch({ [STALLS_URL]: () => jsonResponse({ stalls: [] }) });

    renderApp('/');

    expect(await screen.findByRole('heading', { name: 'No stalls yet' })).toBeInTheDocument();
  });

  it('shows an error with a Retry button that loads the stalls again', async () => {
    mockFetch({
      [STALLS_URL]: [
        () => jsonResponse({ message: 'boom' }, 500),
        () => jsonResponse({ stalls: [makeStall({ name: 'Back Again' })] }),
      ],
    });
    const user = userEvent.setup();

    renderApp('/');

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load stalls');
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('article', { name: 'Back Again' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the error when the network itself fails', async () => {
    mockFetch({ [STALLS_URL]: () => Promise.reject(new TypeError('Failed to fetch')) });

    renderApp('/');

    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });
});
