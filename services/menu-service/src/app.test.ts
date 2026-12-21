import { afterAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { menuPreview } from './menu-preview.js';
import type { MenuStore } from './menu-store.js';
import type { Dish, StallDetail } from './schemas.js';

const chickenRice: StallDetail = {
  id: '6f1c2a4e-0000-4000-8000-000000000001',
  name: 'Ah Kow Hainanese Chicken Rice',
  stallNumber: '#01-05',
  hawkerCentre: 'Maxwell Food Centre',
  cuisine: 'Chicken Rice',
  isOpen: true,
  avgPrepMinutes: 5,
  pausedUntil: null,
  photoDishId: null,
  dishes: [
    {
      id: '6f1c2a4e-0000-4000-8000-0000000000a1',
      name: 'Steamed Chicken Rice',
      description: 'Poached chicken on fragrant rice',
      priceCents: 450,
      isAvailable: true,
      imageUrl: null,
      isFeatured: false,
    },
  ],
};

const laksa: StallDetail = {
  id: '6f1c2a4e-0000-4000-8000-000000000002',
  name: 'Katong Corner Laksa',
  stallNumber: '#01-42',
  hawkerCentre: 'Maxwell Food Centre',
  cuisine: 'Laksa',
  isOpen: false,
  avgPrepMinutes: 7,
  pausedUntil: null,
  photoDishId: null,
  dishes: [],
};

// An in-memory stand-in for Postgres: same interface, data in an array.
function fakeStore(initial: StallDetail[]): MenuStore {
  // Deep copy, so writes in one test never change the fixtures above.
  const stalls = structuredClone(initial);
  const summary = ({ dishes, ...rest }: StallDetail) => rest;
  const findStall = (id: string) => stalls.find((stall) => stall.id === id);
  const findDish = (id: string) =>
    stalls.flatMap((stall) => stall.dishes).find((dish) => dish.id === id);

  return {
    // The list endpoint returns stalls with a preview of their menu, not the dishes.
    listStalls: async () =>
      stalls.map((stall) => ({
        ...summary(stall),
        ...menuPreview(
          stall.dishes
            .filter((dish) => dish.isAvailable)
            // A stable sort: the menu's own order within featured and not.
            .sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured)),
          stall.dishes.find((dish) => dish.id === stall.photoDishId)?.imageUrl ?? null,
        ),
      })),
    getStall: async (id) => findStall(id) ?? null,
    updateStall: async (id, { pauseMinutes, ...changes }) => {
      const stall = findStall(id);
      if (!stall) return null;
      Object.assign(stall, changes);
      if (pauseMinutes !== undefined) {
        stall.pausedUntil =
          pauseMinutes > 0 ? new Date(Date.now() + pauseMinutes * 60_000).toISOString() : null;
      }
      return summary(stall);
    },
    createDish: async (stallId, input) => {
      const stall = findStall(stallId);
      if (!stall) return null;
      const dish = { id: crypto.randomUUID(), ...input, isFeatured: false };
      stall.dishes.push(dish);
      return dish;
    },
    updateDish: async (id, changes) => {
      const dish = findDish(id);
      if (!dish) return null;
      Object.assign(dish, changes);
      return dish;
    },
    setStallPhoto: async (stallId, dishId) => {
      const stall = findStall(stallId);
      if (!stall) return null;
      const dish = dishId === null ? null : stall.dishes.find((d) => d.id === dishId);
      if (dish === undefined || (dish && !dish.imageUrl)) return 'not-allowed';
      stall.photoDishId = dishId;
      return summary(stall);
    },
    moveDish: async (id, direction) => {
      const dish = findDish(id);
      if (!dish) return null;
      const stall = stalls.find((s) => s.dishes.includes(dish))!;
      const from = stall.dishes.indexOf(dish);
      const sameList = (d: Dish, i: number) =>
        d.isFeatured === dish.isFeatured && (direction === 'up' ? i < from : i > from);
      const to =
        direction === 'up'
          ? stall.dishes.findLastIndex(sameList)
          : stall.dishes.findIndex(sameList);
      if (to !== -1) [stall.dishes[from], stall.dishes[to]] = [stall.dishes[to]!, dish];
      return stall;
    },
    setDishFeatured: async (id, isFeatured) => {
      const dish = findDish(id);
      if (!dish) return null;
      const stall = stalls.find((s) => s.dishes.includes(dish))!;
      const others = stall.dishes.filter((d) => d.isFeatured && d !== dish).length;
      if (isFeatured && others >= 3) return 'too-many';
      dish.isFeatured = isFeatured;
      return dish;
    },
  };
}

const UNKNOWN_ID = '6f1c2a4e-0000-4000-8000-000000000999';
const chickenRiceDish = chickenRice.dishes[0]!;

// The admin key the menu-editing tests send (see requireAdminKey in app.ts).
const ADMIN_KEY = 'test-admin-key-0123456789';
const asAdmin = { authorization: `Bearer ${ADMIN_KEY}` };

describe('GET /health', () => {
  const app = buildApp({ store: fakeStore([]) });
  afterAll(() => app.close());

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'menu-service' });
  });

  it('sends security headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['strict-transport-security']).toBeDefined();
    // JSON, not HTML pages: no CSP (see @stallcall/shared/security-headers).
    expect(res.headers['content-security-policy']).toBeUndefined();
  });

  it('lets the apps, on other sites, show dish photos', async () => {
    const res = await app.inject({ method: 'GET', url: '/images/dishes/char-kway-teow-small.jpg' });

    expect(res.statusCode).toBe(200);
    // same-origin here would make browsers refuse the <img> on the apps' sites.
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
  });
});

describe("GET /wake (the apps' wake-up check)", () => {
  const app = buildApp({ store: fakeStore([]) });
  afterAll(() => app.close());

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/wake' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'menu-service' });
  });
});

describe('GET /stalls', () => {
  it('returns every stall from the store, with a preview of its menu instead of dishes', async () => {
    const app = buildApp({ store: fakeStore([chickenRice, laksa]) });

    const res = await app.inject({ method: 'GET', url: '/stalls' });

    expect(res.statusCode).toBe(200);
    const { stalls } = res.json();
    expect(stalls.map((s: { name: string }) => s.name)).toEqual([chickenRice.name, laksa.name]);
    expect(stalls[0]).not.toHaveProperty('dishes');
    expect(stalls[0]).toHaveProperty('previewDishes');
    expect(stalls[0]).toHaveProperty('fromPriceCents');
    await app.close();
  });

  it('returns an empty list when there are no stalls', async () => {
    const app = buildApp({ store: fakeStore([]) });

    const res = await app.inject({ method: 'GET', url: '/stalls' });

    expect(res.json()).toEqual({ stalls: [] });
    await app.close();
  });
});

describe('GET /stalls/:id', () => {
  const app = buildApp({ store: fakeStore([chickenRice, laksa]) });
  afterAll(() => app.close());

  it('returns the stall with its dishes', async () => {
    const res = await app.inject({ method: 'GET', url: `/stalls/${chickenRice.id}` });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual(chickenRice);
  });

  it('returns 404 for an unknown stall', async () => {
    const res = await app.inject({ method: 'GET', url: `/stalls/${UNKNOWN_ID}` });

    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({ error: 'Not Found', message: 'Stall not found' });
  });

  it('returns 400 when the id is not a UUID', async () => {
    const res = await app.inject({ method: 'GET', url: '/stalls/not-a-uuid' });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'Bad Request' });
  });
});

describe('PATCH /stalls/:id', () => {
  const app = buildApp({ store: fakeStore([chickenRice, laksa]), adminApiKey: ADMIN_KEY });
  afterAll(() => app.close());

  it('closes a stall, without the admin key, and the change is visible afterwards', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/stalls/${chickenRice.id}`,
      payload: { isOpen: false },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ isOpen: false, avgPrepMinutes: 5 });
    const after = await app.inject({ method: 'GET', url: `/stalls/${chickenRice.id}` });
    expect(after.json().isOpen).toBe(false);
  });

  it('pauses new orders for a while, and takes them again', async () => {
    const patch = (pauseMinutes: number) =>
      app.inject({ method: 'PATCH', url: `/stalls/${laksa.id}`, payload: { pauseMinutes } });

    const paused = (await patch(15)).json();
    const minutesLeft = (Date.parse(paused.pausedUntil) - Date.now()) / 60_000;
    expect(minutesLeft).toBeGreaterThan(14.9);
    expect(minutesLeft).toBeLessThanOrEqual(15);
    // Everyone sees it: the customers' stall list too.
    const list = (await app.inject({ method: 'GET', url: '/stalls' })).json();
    expect(list.stalls.find((st: { id: string }) => st.id === laksa.id).pausedUntil).toBe(
      paused.pausedUntil,
    );

    expect((await patch(0)).json().pausedUntil).toBeNull();
  });

  it('returns 404 for an unknown stall', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/stalls/${UNKNOWN_ID}`,
      payload: { isOpen: true },
    });

    expect(res.statusCode).toBe(404);
  });

  it.each([
    ['an empty body', {}],
    ['only unknown fields', { open: true }],
    ['a prep time of 0', { avgPrepMinutes: 0 }],
    ['a non-whole prep time', { avgPrepMinutes: 2.5 }],
    ['the wrong type', { isOpen: 'yes' }],
    ['a negative pause', { pauseMinutes: -5 }],
    ['a pause over two hours', { pauseMinutes: 121 }],
  ])('returns 400 for %s', async (_label, payload) => {
    const res = await app.inject({
      method: 'PATCH',
      url: `/stalls/${chickenRice.id}`,
      payload,
    });

    expect(res.statusCode).toBe(400);
  });
});

describe('PATCH /dishes/:id/availability', () => {
  const app = buildApp({ store: fakeStore([chickenRice, laksa]), adminApiKey: ADMIN_KEY });
  afterAll(() => app.close());
  const url = `/dishes/${chickenRiceDish.id}/availability`;

  it('marks a dish sold out and back, without the admin key', async () => {
    const soldOut = await app.inject({ method: 'PATCH', url, payload: { isAvailable: false } });
    expect(soldOut.statusCode).toBe(200);
    expect(soldOut.json().isAvailable).toBe(false);

    const back = await app.inject({ method: 'PATCH', url, payload: { isAvailable: true } });
    expect(back.json().isAvailable).toBe(true);
  });

  it("can't be used to change a price", async () => {
    const res = await app.inject({
      method: 'PATCH',
      url,
      payload: { isAvailable: true, priceCents: 1 },
    });

    // The price is dropped before it reaches the store.
    expect(res.json().priceCents).toBe(chickenRiceDish.priceCents);
  });

  it('returns 404 for an unknown dish, and 400 without isAvailable', async () => {
    const unknown = `/dishes/${UNKNOWN_ID}/availability`;
    const missing = await app.inject({
      method: 'PATCH',
      url: unknown,
      payload: { isAvailable: false },
    });
    expect(missing.statusCode).toBe(404);
    expect((await app.inject({ method: 'PATCH', url, payload: {} })).statusCode).toBe(400);
  });
});

describe('PATCH /dishes/:id/featured', () => {
  const dishes = ['Kopi', 'Teh', 'Milo', 'Bandung'].map((name, i) => ({
    ...chickenRiceDish,
    id: `6f1c2a4e-0000-4000-8000-0000000000b${i}`,
    name,
  }));
  const drinks = { ...laksa, id: '6f1c2a4e-0000-4000-8000-000000000003', dishes };
  const app = buildApp({ store: fakeStore([drinks]), adminApiKey: ADMIN_KEY });
  afterAll(() => app.close());
  const feature = (i: number, isFeatured: boolean) =>
    app.inject({
      method: 'PATCH',
      url: `/dishes/${dishes[i]!.id}/featured`,
      payload: { isFeatured },
    });

  it('features a dish and stops, without the admin key', async () => {
    const featured = await feature(0, true);
    expect(featured.statusCode).toBe(200);
    expect(featured.json().isFeatured).toBe(true);

    expect((await feature(0, false)).json().isFeatured).toBe(false);
  });

  it('features at most 3 dishes a stall, and featuring one again is fine', async () => {
    for (const i of [0, 1, 2]) expect((await feature(i, true)).statusCode).toBe(200);

    const fourth = await feature(3, true);
    expect(fourth.statusCode).toBe(409);
    expect(fourth.json().message).toBe('A stall can feature up to 3 dishes');
    expect((await feature(2, true)).statusCode).toBe(200);
  });

  it('puts featured dishes first in the stall list', async () => {
    const list = (await app.inject({ method: 'GET', url: '/stalls' })).json();
    // Featured first, in the stall's order (Bandung isn't featured).
    expect(list.stalls[0].previewDishes.map((d: { name: string }) => d.name)).toEqual([
      'Kopi',
      'Teh',
      'Milo',
    ]);
  });

  it('returns 404 for an unknown dish, and 400 without isFeatured', async () => {
    const unknown = await app.inject({
      method: 'PATCH',
      url: `/dishes/${UNKNOWN_ID}/featured`,
      payload: { isFeatured: true },
    });
    expect(unknown.statusCode).toBe(404);
    const url = `/dishes/${dishes[0]!.id}/featured`;
    expect((await app.inject({ method: 'PATCH', url, payload: {} })).statusCode).toBe(400);
  });
});

describe('PUT /stalls/:id/photo', () => {
  const withPhoto = (name: string, i: number) => ({
    ...chickenRiceDish,
    id: `6f1c2a4e-0000-4000-8000-0000000000d${i}`,
    name,
    imageUrl: `/images/dishes/${name.toLowerCase()}.jpg`,
  });
  const kopi = withPhoto('Kopi', 0);
  const teh = { ...withPhoto('Teh', 1), isFeatured: true };
  const noPhoto = { ...chickenRiceDish, id: '6f1c2a4e-0000-4000-8000-0000000000d2' };
  const drinks = {
    ...laksa,
    id: '6f1c2a4e-0000-4000-8000-000000000005',
    dishes: [kopi, teh, noPhoto],
  };
  const app = buildApp({ store: fakeStore([drinks, chickenRice]), adminApiKey: ADMIN_KEY });
  afterAll(() => app.close());
  const pick = (dishId: string | null, stallId = drinks.id) =>
    app.inject({ method: 'PUT', url: `/stalls/${stallId}/photo`, payload: { dishId } });
  const listed = async () =>
    (await app.inject({ method: 'GET', url: '/stalls' }))
      .json()
      .stalls.find((s: { id: string }) => s.id === drinks.id);

  it("shows the first featured dish's photo until the stall picks one", async () => {
    expect(await listed()).toMatchObject({ photoDishId: null, photoUrl: teh.imageUrl });
  });

  it('picks a dish as the stall photo, without the admin key, and clears it', async () => {
    const picked = await pick(kopi.id);
    expect(picked.statusCode).toBe(200);
    expect(picked.json().photoDishId).toBe(kopi.id);
    expect(await listed()).toMatchObject({ photoUrl: kopi.imageUrl });

    expect((await pick(null)).json().photoDishId).toBeNull();
    expect(await listed()).toMatchObject({ photoUrl: teh.imageUrl });
  });

  it("refuses a dish with no photo, or another stall's", async () => {
    const without = await pick(noPhoto.id);
    expect(without.statusCode).toBe(400);
    expect(without.json().message).toBe("Pick a dish on this stall's menu that has a photo");
    expect((await pick(kopi.id, chickenRice.id)).statusCode).toBe(400);
  });

  it('returns 404 for an unknown stall, and 400 without dishId', async () => {
    expect((await pick(null, UNKNOWN_ID)).statusCode).toBe(404);
    const url = `/stalls/${drinks.id}/photo`;
    expect((await app.inject({ method: 'PUT', url, payload: {} })).statusCode).toBe(400);
  });
});

describe('POST /dishes/:id/move', () => {
  const dishes = ['Kopi', 'Teh', 'Milo'].map((name, i) => ({
    ...chickenRiceDish,
    id: `6f1c2a4e-0000-4000-8000-0000000000c${i}`,
    name,
  }));
  const drinks = { ...laksa, id: '6f1c2a4e-0000-4000-8000-000000000004', dishes };
  const app = buildApp({ store: fakeStore([drinks]), adminApiKey: ADMIN_KEY });
  afterAll(() => app.close());
  const move = (i: number, direction: string) =>
    app.inject({ method: 'POST', url: `/dishes/${dishes[i]!.id}/move`, payload: { direction } });
  const names = (res: { json: () => { dishes: { name: string }[] } }) =>
    res.json().dishes.map((d) => d.name);

  it('moves a dish up or down, without the admin key, and answers with the new menu', async () => {
    const up = await move(2, 'up');
    expect(up.statusCode).toBe(200);
    expect(names(up)).toEqual(['Kopi', 'Milo', 'Teh']);

    expect(names(await move(0, 'down'))).toEqual(['Milo', 'Kopi', 'Teh']);
  });

  it('leaves the menu alone when the dish is already first', async () => {
    const res = await move(2, 'up'); // Milo, first after the test above

    expect(names(res)).toEqual(['Milo', 'Kopi', 'Teh']);
  });

  it('moves a dish past the next one in its own list only', async () => {
    const menu = ['Kopi', 'Teh', 'Milo'].map((name, i) => ({
      ...chickenRiceDish,
      id: `6f1c2a4e-0000-4000-8000-0000000000e${i}`,
      name,
      isFeatured: name !== 'Teh',
    }));
    const stall = { ...laksa, id: '6f1c2a4e-0000-4000-8000-000000000006', dishes: menu };
    const own = buildApp({ store: fakeStore([stall]) });

    const res = await own.inject({
      method: 'POST',
      url: `/dishes/${menu[2]!.id}/move`,
      payload: { direction: 'up' },
    });

    expect(names(res)).toEqual(['Milo', 'Teh', 'Kopi']);
    await own.close();
  });

  it('returns 404 for an unknown dish, and 400 for another direction', async () => {
    const unknown = await app.inject({
      method: 'POST',
      url: `/dishes/${UNKNOWN_ID}/move`,
      payload: { direction: 'up' },
    });
    expect(unknown.statusCode).toBe(404);
    expect((await move(0, 'sideways')).statusCode).toBe(400);
  });
});

describe('POST /stalls/:id/dishes', () => {
  const app = buildApp({ store: fakeStore([chickenRice, laksa]), adminApiKey: ADMIN_KEY });
  afterAll(() => app.close());

  it('creates a dish with defaults filled in', async () => {
    const res = await app.inject({
      method: 'POST',
      headers: asAdmin,
      url: `/stalls/${laksa.id}/dishes`,
      payload: { name: '  Laksa  ', priceCents: 600 },
    });

    expect(res.statusCode).toBe(201);
    expect(res.json()).toEqual({
      id: expect.any(String),
      name: 'Laksa', // trimmed
      description: '',
      priceCents: 600,
      isAvailable: true,
      imageUrl: null,
      isFeatured: false,
    });
    const stall = await app.inject({ method: 'GET', url: `/stalls/${laksa.id}` });
    expect(stall.json().dishes).toHaveLength(1);
  });

  it('returns 404 for an unknown stall', async () => {
    const res = await app.inject({
      method: 'POST',
      headers: asAdmin,
      url: `/stalls/${UNKNOWN_ID}/dishes`,
      payload: { name: 'Laksa', priceCents: 600 },
    });

    expect(res.statusCode).toBe(404);
  });

  it.each([
    ['a missing price', { name: 'Laksa' }],
    ['a price in dollars instead of cents', { name: 'Laksa', priceCents: 6.5 }],
    ['a zero price', { name: 'Laksa', priceCents: 0 }],
    ['a blank name', { name: '   ', priceCents: 600 }],
    ['an invalid image URL', { name: 'Laksa', priceCents: 600, imageUrl: 'not a url' }],
  ])('returns 400 for %s', async (_label, payload) => {
    const res = await app.inject({
      method: 'POST',
      headers: asAdmin,
      url: `/stalls/${laksa.id}/dishes`,
      payload,
    });

    expect(res.statusCode).toBe(400);
  });
});

describe('PATCH /dishes/:id', () => {
  const app = buildApp({ store: fakeStore([chickenRice, laksa]), adminApiKey: ADMIN_KEY });
  afterAll(() => app.close());

  it('changes the price and keeps the other fields', async () => {
    const res = await app.inject({
      method: 'PATCH',
      headers: asAdmin,
      url: `/dishes/${chickenRiceDish.id}`,
      payload: { priceCents: 500 },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ...chickenRiceDish, priceCents: 500 });
  });

  it('marks a dish sold out', async () => {
    const res = await app.inject({
      method: 'PATCH',
      headers: asAdmin,
      url: `/dishes/${chickenRiceDish.id}`,
      payload: { isAvailable: false },
    });

    expect(res.json().isAvailable).toBe(false);
  });

  it('returns 404 for an unknown dish', async () => {
    const res = await app.inject({
      method: 'PATCH',
      headers: asAdmin,
      url: `/dishes/${UNKNOWN_ID}`,
      payload: { priceCents: 500 },
    });

    expect(res.statusCode).toBe(404);
  });

  it.each([
    ['an empty body', {}],
    ['a negative price', { priceCents: -100 }],
    ['a field that cannot be changed here', { name: 'New name' }],
  ])('returns 400 for %s', async (_label, payload) => {
    const res = await app.inject({
      method: 'PATCH',
      headers: asAdmin,
      url: `/dishes/${chickenRiceDish.id}`,
      payload,
    });

    expect(res.statusCode).toBe(400);
  });
});

describe('GET /images/...', () => {
  const app = buildApp({ store: fakeStore([]) });
  afterAll(() => app.close());

  it('serves dish pictures', async () => {
    const res = await app.inject({ method: 'GET', url: '/images/dishes/half-chicken.jpg' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('image/jpeg');
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
  });

  it('returns 404 for a picture that does not exist', async () => {
    const res = await app.inject({ method: 'GET', url: '/images/dishes/nope.svg' });

    expect(res.statusCode).toBe(404);
  });

  it('serves nothing outside the pictures folder', async () => {
    const res = await app.inject({ method: 'GET', url: '/images/../package.json' });

    expect(res.statusCode).toBe(404);
  });
});

describe('API docs', () => {
  const app = buildApp({ store: fakeStore([]) });
  afterAll(() => app.close());

  it('serves an OpenAPI description of every route', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/json' });

    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc.openapi).toMatch(/^3\./);
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining(['/health', '/stalls', '/stalls/{id}']),
    );
  });

  it('serves the interactive docs page', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs' });

    expect(res.statusCode).toBeLessThan(400);
  });
});

describe('CORS', () => {
  const APP = 'https://stallcall.pages.dev';
  const preflight = (app: { inject: ReturnType<typeof buildApp>['inject'] }, origin: string) =>
    app.inject({
      method: 'OPTIONS',
      url: '/stalls',
      headers: {
        origin,
        'access-control-request-method': 'GET',
        'access-control-request-headers': 'content-type',
      },
    });

  it('lets the configured apps call from a browser', async () => {
    const app = buildApp({ store: fakeStore([]), corsOrigins: [APP] });

    const res = await app.inject({ method: 'GET', url: '/stalls', headers: { origin: APP } });
    expect(res.headers['access-control-allow-origin']).toBe(APP);
    // The browser's check before a JSON GET.
    const pre = await preflight(app, APP);
    expect(pre.statusCode).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe(APP);
    expect(String(pre.headers['access-control-allow-methods'])).toContain('GET');
    await app.close();
  });

  it('lets the apps use every method a route takes', async () => {
    const app = buildApp({ store: fakeStore([]), corsOrigins: [APP] });
    const methods = new Set<string>();
    app.addHook('onRoute', (route) => {
      for (const method of [route.method].flat()) methods.add(method);
    });
    await app.ready();
    methods.delete('OPTIONS'); // the preflight itself

    const pre = await preflight(app, APP);
    const allowed = String(pre.headers['access-control-allow-methods']).split(/,\s*/);

    expect(methods.size).toBeGreaterThan(2);
    expect(allowed).toEqual(expect.arrayContaining([...methods]));
    await app.close();
  });

  it('does not let other sites call', async () => {
    const app = buildApp({ store: fakeStore([]), corsOrigins: [APP] });

    const res = await app.inject({
      method: 'GET',
      url: '/stalls',
      headers: { origin: 'https://evil.example' },
    });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    expect(
      (await preflight(app, 'https://evil.example')).headers['access-control-allow-origin'],
    ).toBeUndefined();
    await app.close();
  });

  it('adds no CORS headers when none are configured (dev, behind the proxy)', async () => {
    const app = buildApp({ store: fakeStore([]), corsOrigins: [] });

    const res = await app.inject({ method: 'GET', url: '/stalls', headers: { origin: APP } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
    await app.close();
  });
});

describe('changing prices or dishes needs the admin key', () => {
  // The two routes that change what customers pay or can buy.
  const edits = () => [
    {
      method: 'POST' as const,
      url: `/stalls/${chickenRice.id}/dishes`,
      payload: { name: 'Free Chicken', priceCents: 1 },
    },
    {
      method: 'PATCH' as const,
      url: `/dishes/${chickenRice.dishes[0]!.id}`,
      payload: { priceCents: 1 },
    },
  ];

  it.each([
    ['no key', {}],
    ['a wrong key', { authorization: 'Bearer not-the-admin-key-at-all' }],
    ['a key of a different length', { authorization: 'Bearer x' }],
    ['another scheme', { authorization: `Basic ${ADMIN_KEY}` }],
  ])('refuses %s with 401, and changes nothing', async (_label, headers) => {
    const app = buildApp({ store: fakeStore([chickenRice, laksa]), adminApiKey: ADMIN_KEY });

    for (const edit of edits()) {
      const res = await app.inject({ ...edit, headers });
      expect(res.statusCode, `${edit.method} ${edit.url}`).toBe(401);
      expect(res.headers['www-authenticate']).toBe('Bearer');
      expect(res.json().message).toBe('Changing prices or dishes needs the admin key');
    }
    const stall = (await app.inject({ method: 'GET', url: `/stalls/${chickenRice.id}` })).json();
    expect(stall.dishes[0].priceCents).toBe(chickenRiceDish.priceCents);
    expect(stall.dishes.map((d: { name: string }) => d.name)).not.toContain('Free Chicken');
    await app.close();
  });

  it('turns editing off when the server has no admin key', async () => {
    const app = buildApp({ store: fakeStore([chickenRice, laksa]) });

    for (const edit of edits()) {
      const res = await app.inject({ ...edit, headers: asAdmin });
      expect(res.statusCode, `${edit.method} ${edit.url}`).toBe(403);
      expect(res.json().message).toBe('Changing prices or dishes is turned off on this server');
    }
    await app.close();
  });

  it('keeps reading the menu open to everyone', async () => {
    const app = buildApp({ store: fakeStore([chickenRice, laksa]), adminApiKey: ADMIN_KEY });

    expect((await app.inject({ method: 'GET', url: '/stalls' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: `/stalls/${chickenRice.id}` })).statusCode).toBe(
      200,
    );
    await app.close();
  });

  it('marks exactly the editing routes as needing the key in the API docs', async () => {
    const app = buildApp({ store: fakeStore([]), adminApiKey: ADMIN_KEY });
    await app.ready();

    const { paths } = (await app.inject({ method: 'GET', url: '/docs/json' })).json();
    const locked = Object.entries(paths).flatMap(([path, ops]) =>
      Object.entries(ops as Record<string, { security?: unknown }>)
        .filter(([, op]) => op.security)
        .map(([method]) => `${method.toUpperCase()} ${path}`),
    );
    expect(locked.sort()).toEqual(['PATCH /dishes/{id}', 'POST /stalls/{id}/dishes']);
    await app.close();
  });
});
