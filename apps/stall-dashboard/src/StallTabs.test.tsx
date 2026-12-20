import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { StallDetail } from './api.ts';
import { formatClock } from './clock.ts';
import { makeDish, makeOrder, makeStall, STALL_ID } from './fixtures.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const STALL_URL = `/api/menu/stalls/${STALL_ID}`;
const ORDERS_URL = `/api/order/stalls/${STALL_ID}/orders`;

const RICE = makeDish({ id: 'dish-rice', name: 'Steamed Chicken Rice', priceCents: 550 });
const KAILAN = makeDish({ id: 'dish-kailan', name: 'Oyster Sauce Kailan', priceCents: 500 });

// The stall and its (empty) board, plus whatever else a test needs.
function serve(stall: StallDetail, more: Parameters<typeof mockFetch>[0] = {}) {
  return mockFetch({
    [STALL_URL]: () => jsonResponse(stall),
    [ORDERS_URL]: () => jsonResponse({ orders: [] }),
    ...more,
  });
}

// menu-service's answer to PATCH /stalls/:id: the stall with the changes made.
function answerStallChanges(stall: StallDetail) {
  return (_url: string, init?: RequestInit) => {
    const { pauseMinutes, ...changes } = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const pausedUntil =
      typeof pauseMinutes === 'number' && pauseMinutes > 0
        ? new Date(Date.now() + pauseMinutes * 60_000).toISOString()
        : pauseMinutes === 0
          ? null
          : stall.pausedUntil;
    const { dishes: _dishes, ...summary } = stall;
    return jsonResponse({ ...summary, ...changes, pausedUntil });
  };
}

const bodyOf = (fetch: ReturnType<typeof mockFetch>, method: string) =>
  fetch.mock.calls
    .filter(([, init]) => init?.method === method)
    .map(([, init]) => JSON.parse(String(init?.body)));

describe('the stall tabs', () => {
  it('moves between Orders, Menu and Settings, counting new orders on the way', async () => {
    mockFetch({
      [STALL_URL]: () => jsonResponse(makeStall({ dishes: [RICE] })),
      [ORDERS_URL]: () =>
        jsonResponse({
          orders: [makeOrder({ status: 'RECEIVED' }), makeOrder({ status: 'READY' })],
        }),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}`);

    const tabs = await screen.findByRole('navigation', { name: 'Stall' });
    // One order waiting to be started.
    expect(await within(tabs).findByRole('link', { name: 'Orders, 1 new' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await user.click(within(tabs).getByRole('link', { name: 'Menu' }));
    expect(await screen.findByRole('heading', { name: 'Menu' })).toBeInTheDocument();
    expect(within(tabs).getByRole('link', { name: 'Menu' })).toHaveAttribute(
      'aria-current',
      'page',
    );

    await user.click(within(tabs).getByRole('link', { name: 'Settings' }));
    expect(await screen.findByRole('heading', { name: 'Stall status' })).toBeInTheDocument();
  });
});

describe('Menu tab', () => {
  it('lists the dishes with their prices, and how many are sold out', async () => {
    serve(makeStall({ dishes: [RICE, { ...KAILAN, isAvailable: false }] }));

    renderApp(`/stalls/${STALL_ID}/menu`);

    expect(await screen.findByText('2 dishes · 1 sold out')).toBeInTheDocument();
    const kailan = screen.getByRole('article', { name: 'Oyster Sauce Kailan' });
    expect(kailan).toHaveTextContent('S$5.00');
    expect(within(kailan).getByRole('switch')).not.toBeChecked();
    expect(
      within(screen.getByRole('article', { name: 'Steamed Chicken Rice' })).getByRole('switch'),
    ).toBeChecked();
  });

  it('marks a dish sold out, without the admin key', async () => {
    const fetch = serve(makeStall({ dishes: [RICE] }), {
      'PATCH /api/menu/dishes/dish-rice/availability': () =>
        jsonResponse({ ...RICE, isAvailable: false }),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);

    await user.click(await screen.findByRole('switch', { name: 'Steamed Chicken Rice available' }));

    expect(bodyOf(fetch, 'PATCH')).toEqual([{ isAvailable: false }]);
    expect(await screen.findByText('1 dish · 1 sold out')).toBeInTheDocument();
    expect(screen.getByRole('switch')).not.toBeChecked();
    // No Authorization header: the tablet has no key, and doesn't need one.
    const [, init] = fetch.mock.calls.find(([, i]) => i?.method === 'PATCH')!;
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  });

  it('says so, and changes nothing, when the change fails', async () => {
    serve(makeStall({ dishes: [RICE] }), {
      'PATCH /api/menu/dishes/dish-rice/availability': () => jsonResponse({}, 500),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);

    await user.click(await screen.findByRole('switch', { name: 'Steamed Chicken Rice available' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save. Try again.');
    expect(screen.getByRole('switch')).toBeChecked();
  });
});

describe('Menu tab: featured dishes', () => {
  const featureButton = (name: string) => screen.findByRole('button', { name: `Feature ${name}` });

  it('features a dish, without the admin key', async () => {
    const fetch = serve(makeStall({ dishes: [RICE] }), {
      'PATCH /api/menu/dishes/dish-rice/featured': () =>
        jsonResponse({ ...RICE, isFeatured: true }),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);
    expect(await screen.findByText('0 of 3')).toBeInTheDocument();
    expect(screen.getByText(/No picks yet/)).toBeInTheDocument();

    await user.click(await featureButton('Steamed Chicken Rice'));

    expect(bodyOf(fetch, 'PATCH')).toEqual([{ isFeatured: true }]);
    expect(await screen.findByText('1 of 3')).toBeInTheDocument();
    // It moves up into the stall's picks.
    const picks = screen.getByRole('list', { name: 'Stall’s picks' });
    expect(
      within(picks).getByRole('article', { name: 'Steamed Chicken Rice' }),
    ).toBeInTheDocument();
    expect(await featureButton('Steamed Chicken Rice')).toHaveAttribute('aria-pressed', 'true');
  });

  it('lets no more than 3 be featured, until one is unstarred', async () => {
    const starred = ['Kopi', 'Teh', 'Milo'].map((name) =>
      makeDish({ id: `dish-${name}`, name, isFeatured: true }),
    );
    serve(makeStall({ dishes: [...starred, RICE] }));
    renderApp(`/stalls/${STALL_ID}/menu`);

    expect(await screen.findByText(/Unstar one to pick another/)).toBeInTheDocument();
    expect(await featureButton('Steamed Chicken Rice')).toBeDisabled();
    expect(await featureButton('Kopi')).toBeEnabled();
  });

  it('says so when featuring fails', async () => {
    serve(makeStall({ dishes: [RICE] }), {
      'PATCH /api/menu/dishes/dish-rice/featured': () => jsonResponse({}, 409),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);

    await user.click(await featureButton('Steamed Chicken Rice'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save. Try again.');
  });
});

describe('Menu tab: saving fails', () => {
  it('says so on the card tapped last only, and clears it on the next save', async () => {
    serve(makeStall({ dishes: [RICE, KAILAN] }), {
      'PATCH /api/menu/dishes/dish-rice/availability': () => jsonResponse({}, 500),
      'PATCH /api/menu/dishes/dish-kailan/availability': [
        () => jsonResponse({}, 500),
        () => jsonResponse({ ...KAILAN, isAvailable: false }),
      ],
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);
    const card = (name: string) => screen.getByRole('article', { name });

    await user.click(await screen.findByRole('switch', { name: 'Steamed Chicken Rice available' }));
    expect(await within(card('Steamed Chicken Rice')).findByRole('alert')).toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: 'Oyster Sauce Kailan available' }));
    expect(await within(card('Oyster Sauce Kailan')).findByRole('alert')).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    await user.click(screen.getByRole('switch', { name: 'Oyster Sauce Kailan available' }));
    await screen.findByText('2 dishes · 1 sold out');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('Menu tab: the two lists', () => {
  it("shows the stall's picks first, then everything else, each numbered from 1", async () => {
    const kopi = makeDish({ id: 'dish-kopi', name: 'Kopi', isFeatured: true });
    const teh = makeDish({ id: 'dish-teh', name: 'Teh' });
    serve(makeStall({ dishes: [teh, kopi, RICE] }));
    renderApp(`/stalls/${STALL_ID}/menu`);

    const picks = await screen.findByRole('list', { name: 'Stall’s picks' });
    const rest = screen.getByRole('list', { name: 'Everything else' });
    const names = (list: HTMLElement) =>
      within(list)
        .getAllByRole('article')
        .map((dish) => dish.ariaLabel);
    expect(names(picks)).toEqual(['Kopi']);
    expect(names(rest)).toEqual(['Teh', 'Steamed Chicken Rice']);
    // Kopi is first and last of its list; Teh first of its own.
    expect(within(picks).getByRole('button', { name: 'Move Kopi up' })).toBeDisabled();
    expect(within(picks).getByRole('button', { name: 'Move Kopi down' })).toBeDisabled();
    expect(within(rest).getByRole('button', { name: 'Move Teh up' })).toBeDisabled();
    expect(within(rest).getByRole('button', { name: 'Move Teh down' })).toBeEnabled();
  });
});

describe('Menu tab: the stall photo', () => {
  const KOPI = makeDish({ id: 'dish-kopi', name: 'Kopi', imageUrl: '/images/dishes/kopi.jpg' });
  const TEH = makeDish({ id: 'dish-teh', name: 'Teh', imageUrl: '/images/dishes/teh.jpg' });
  const photoButton = (name: string) =>
    screen.findByRole('button', { name: `Use ${name} as the stall photo` });

  it('picks one dish as the stall photo, moving it from another', async () => {
    const fetch = serve(makeStall({ dishes: [KOPI, TEH], photoDishId: 'dish-kopi' }), {
      [`PUT /api/menu/stalls/${STALL_ID}/photo`]: () =>
        jsonResponse(makeStall({ photoDishId: 'dish-teh' })),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);
    expect(await screen.findByText(/Stall photo: Kopi\./)).toBeInTheDocument();
    expect(await photoButton('Kopi')).toHaveAttribute('aria-pressed', 'true');

    await user.click(await photoButton('Teh'));

    expect(bodyOf(fetch, 'PUT')).toEqual([{ dishId: 'dish-teh' }]);
    expect(await screen.findByText(/Stall photo: Teh\./)).toBeInTheDocument();
    expect(await photoButton('Teh')).toHaveAttribute('aria-pressed', 'true');
    expect(await photoButton('Kopi')).toHaveAttribute('aria-pressed', 'false');
  });

  it('clears the stall photo when its dish is tapped again', async () => {
    const fetch = serve(makeStall({ dishes: [KOPI], photoDishId: 'dish-kopi' }), {
      [`PUT /api/menu/stalls/${STALL_ID}/photo`]: () => jsonResponse(makeStall()),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);

    await user.click(await photoButton('Kopi'));

    expect(bodyOf(fetch, 'PUT')).toEqual([{ dishId: null }]);
    expect(await screen.findByText(/No stall photo picked/)).toBeInTheDocument();
  });

  it('offers no stall photo button for a dish without a photo', async () => {
    serve(makeStall({ dishes: [KOPI, RICE] }));
    renderApp(`/stalls/${STALL_ID}/menu`);

    await photoButton('Kopi');
    expect(
      screen.queryByRole('button', { name: 'Use Steamed Chicken Rice as the stall photo' }),
    ).not.toBeInTheDocument();
  });
});

describe('Menu tab: arranging the menu', () => {
  const TEH = makeDish({ id: 'dish-teh', name: 'Teh' });
  const KOPI = makeDish({ id: 'dish-kopi', name: 'Kopi' });
  const order = () => screen.getAllByRole('article').map((dish) => dish.ariaLabel);

  it('moves a dish up, and shows the order menu-service saved', async () => {
    const fetch = serve(makeStall({ dishes: [KOPI, TEH, RICE] }), {
      'POST /api/menu/dishes/dish-rice/move': () =>
        jsonResponse(makeStall({ dishes: [KOPI, RICE, TEH] })),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);

    await user.click(await screen.findByRole('button', { name: 'Move Steamed Chicken Rice up' }));

    expect(bodyOf(fetch, 'POST')).toEqual([{ direction: 'up' }]);
    await screen.findByRole('button', { name: 'Move Teh down' });
    expect(order()).toEqual(['Kopi', 'Steamed Chicken Rice', 'Teh']);
    // No Authorization header: the tablet has no key, and doesn't need one.
    const [, init] = fetch.mock.calls.find(([, i]) => i?.method === 'POST')!;
    expect(new Headers(init?.headers).has('Authorization')).toBe(false);
  });

  it("can't move the first dish up or the last one down", async () => {
    serve(makeStall({ dishes: [KOPI, TEH] }));
    renderApp(`/stalls/${STALL_ID}/menu`);

    expect(await screen.findByRole('button', { name: 'Move Kopi up' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Move Kopi down' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Move Teh up' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Move Teh down' })).toBeDisabled();
  });

  it('says so when moving fails, and keeps the order', async () => {
    serve(makeStall({ dishes: [KOPI, TEH] }), {
      'POST /api/menu/dishes/dish-teh/move': () => jsonResponse({}, 500),
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/menu`);

    await user.click(await screen.findByRole('button', { name: 'Move Teh up' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save. Try again.');
    expect(order()).toEqual(['Kopi', 'Teh']);
  });
});

describe('Settings tab', () => {
  it('closes the stall, then opens it again', async () => {
    const stall = makeStall();
    const fetch = serve(stall, { [`PATCH ${STALL_URL}`]: answerStallChanges(stall) });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/settings`);

    await user.click(await screen.findByRole('button', { name: 'Close stall' }));
    expect(await screen.findByText('Closed')).toBeInTheDocument();
    expect(screen.getByText(/can’t order/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open stall' }));
    expect(await screen.findByText('Open')).toBeInTheDocument();
    expect(bodyOf(fetch, 'PATCH')).toEqual([{ isOpen: false }, { isOpen: true }]);
  });

  it('pauses new orders for 15 minutes, and takes them again', async () => {
    const stall = makeStall();
    const fetch = serve(stall, { [`PATCH ${STALL_URL}`]: answerStallChanges(stall) });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/settings`);

    await user.click(await screen.findByRole('button', { name: '15 min' }));

    const paused = await screen.findByText(/^Paused till/);
    const until = bodyOf(fetch, 'PATCH')[0];
    expect(until).toEqual({ pauseMinutes: 15 });
    expect(paused).toHaveTextContent(`Paused till ${formatClock(Date.now() + 15 * 60_000)}.`);
    expect(screen.queryByRole('button', { name: '30 min' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Take orders again' }));
    expect(await screen.findByRole('button', { name: '30 min' })).toBeInTheDocument();
    expect(bodyOf(fetch, 'PATCH')[1]).toEqual({ pauseMinutes: 0 });
  });

  it('offers no pause while the stall is closed', async () => {
    serve(makeStall({ isOpen: false }));

    renderApp(`/stalls/${STALL_ID}/settings`);

    expect(await screen.findByRole('button', { name: '15 min' })).toBeDisabled();
  });

  it('changes the prep time a minute at a time', async () => {
    const stall = makeStall({ avgPrepMinutes: 5 });
    const fetch = serve(stall, {
      [`PATCH ${STALL_URL}`]: [
        answerStallChanges(stall),
        answerStallChanges({ ...stall, avgPrepMinutes: 6 }),
      ],
    });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/settings`);

    await user.click(await screen.findByRole('button', { name: 'One minute more' }));
    expect(await screen.findByText('~6 min')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'One minute less' }));
    expect(await screen.findByText('~5 min')).toBeInTheDocument();

    expect(bodyOf(fetch, 'PATCH')).toEqual([{ avgPrepMinutes: 6 }, { avgPrepMinutes: 5 }]);
  });

  it('shows customers’ wait as the prep time plus a minute per order in the queue', async () => {
    mockFetch({
      [STALL_URL]: () => jsonResponse(makeStall({ avgPrepMinutes: 8 })),
      [ORDERS_URL]: () =>
        jsonResponse({
          orders: [
            makeOrder({ status: 'RECEIVED' }),
            makeOrder({ status: 'PREPARING' }),
            makeOrder({ status: 'READY' }), // done cooking: not in the queue
          ],
        }),
    });

    renderApp(`/stalls/${STALL_ID}/settings`);

    expect(await screen.findByText('~10 min')).toBeInTheDocument();
  });

  it('says so when a change fails', async () => {
    serve(makeStall(), { [`PATCH ${STALL_URL}`]: () => jsonResponse({}, 500) });
    const user = userEvent.setup();
    renderApp(`/stalls/${STALL_ID}/settings`);

    await user.click(await screen.findByRole('button', { name: 'Close stall' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save that');
    expect(screen.getByText('Open')).toBeInTheDocument();
  });
});
