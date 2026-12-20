import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from './db.js';
import { createPrismaMenuStore, type MenuStore } from './menu-store.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// These run the real Prisma store against Postgres (see test-db.ts), to check
// what the in-memory fake in app.test.ts can't: SQL sorting, partial updates
// and how "not found" errors from Postgres become null.

describe.skipIf(!hasTestDb)('Prisma menu store (Postgres)', () => {
  let db: Db;
  let store: MenuStore;

  beforeAll(() => {
    db = createTestDb();
    store = createPrismaMenuStore(db);
  });

  beforeEach(() => emptyTables(db));

  afterAll(() => db.$disconnect());

  function addStall(hawkerCentre: string, stallNumber: string, name = 'Ah Kow Chicken Rice') {
    return db.stall.create({ data: { name, stallNumber, hawkerCentre, cuisine: 'Chinese' } });
  }

  const newDish = (name: string) => ({
    name,
    description: '',
    priceCents: 450,
    isAvailable: true,
    imageUrl: null,
  });

  function addDish(stallId: string, name: string, priceCents = 450) {
    return db.dish.create({ data: { stallId, name, priceCents } });
  }

  describe('listStalls', () => {
    it('sorts by hawker centre, then stall number, with a preview of the menu', async () => {
      const b = await addStall('Maxwell Food Centre', '#01-10');
      const a = await addStall('Maxwell Food Centre', '#01-02');
      const c = await addStall('Amoy Street Food Centre', '#02-05');
      await addDish(a.id, 'Chicken Rice');

      const stalls = await store.listStalls();

      expect(stalls.map((s) => s.id)).toEqual([c.id, a.id, b.id]);
      expect(stalls[1]).toEqual({
        id: a.id,
        name: 'Ah Kow Chicken Rice',
        stallNumber: '#01-02',
        hawkerCentre: 'Maxwell Food Centre',
        cuisine: 'Chinese',
        // Defaults from the database
        isOpen: true,
        avgPrepMinutes: 10,
        pausedUntil: null,
        photoDishId: null,
        photoUrl: null,
        previewDishes: [{ name: 'Chicken Rice', imageUrl: null }],
        fromPriceCents: 450,
      });
      expect(stalls[2]).toMatchObject({ previewDishes: [], fromPriceCents: null });
    });

    it('leaves sold-out dishes out of the preview', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      await addDish(stall.id, 'Chicken Rice', 450);
      const soldOut = await addDish(stall.id, 'Ayam Penyet', 300);
      await db.dish.update({ where: { id: soldOut.id }, data: { isAvailable: false } });

      const [listed] = await store.listStalls();

      expect(listed).toMatchObject({
        previewDishes: [{ name: 'Chicken Rice', imageUrl: null }],
        fromPriceCents: 450,
      });
    });
  });

  describe('pausing new orders', () => {
    it('stores a pause as the time it ends, and clears it with 0', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');

      const paused = await store.updateStall(stall.id, { pauseMinutes: 30 });
      const minutesLeft = (Date.parse(paused!.pausedUntil!) - Date.now()) / 60_000;
      expect(minutesLeft).toBeGreaterThan(29.9);
      expect(minutesLeft).toBeLessThanOrEqual(30);
      expect((await store.getStall(stall.id))?.pausedUntil).toBe(paused!.pausedUntil);
      // Other changes leave a pause alone.
      expect((await store.updateStall(stall.id, { avgPrepMinutes: 8 }))?.pausedUntil).toBe(
        paused!.pausedUntil,
      );

      expect((await store.updateStall(stall.id, { pauseMinutes: 0 }))?.pausedUntil).toBeNull();
    });
  });

  describe('getStall', () => {
    it('returns the stall with only its own dishes, by name where their places tie', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      const other = await addStall('Maxwell Food Centre', '#01-10', 'Lim Brothers');
      await addDish(stall.id, 'Roasted Chicken Rice', 500);
      await addDish(stall.id, 'Half Chicken', 1600);
      await addDish(other.id, 'Char Kway Teow');

      const detail = await store.getStall(stall.id);

      expect(detail?.dishes.map((d) => [d.name, d.priceCents])).toEqual([
        ['Half Chicken', 1600],
        ['Roasted Chicken Rice', 500],
      ]);
      expect(detail?.dishes[0]).toMatchObject({
        description: '',
        isAvailable: true,
        imageUrl: null,
      });
    });

    it('returns null for a stall that does not exist', async () => {
      expect(await store.getStall(crypto.randomUUID())).toBeNull();
    });
  });

  describe('updateStall', () => {
    it('changes only the fields that were sent', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');

      // Zod leaves unsent fields as undefined: they must not overwrite anything.
      const updated = await store.updateStall(stall.id, {
        isOpen: false,
        avgPrepMinutes: undefined,
      });

      expect(updated).toMatchObject({ isOpen: false, avgPrepMinutes: 10 });
      expect(await store.updateStall(stall.id, { avgPrepMinutes: 25 })).toMatchObject({
        isOpen: false,
        avgPrepMinutes: 25,
      });
    });

    it('returns null for a stall that does not exist', async () => {
      expect(await store.updateStall(crypto.randomUUID(), { isOpen: false })).toBeNull();
    });
  });

  describe('createDish', () => {
    it("adds the dish to the stall's menu", async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');

      const dish = await store.createDish(stall.id, {
        name: 'Steamed Chicken Rice',
        description: 'With chilli and ginger',
        priceCents: 450,
        isAvailable: true,
        imageUrl: '/images/dishes/steamed-chicken-rice.jpg',
      });

      expect(dish).toEqual({
        id: expect.any(String),
        name: 'Steamed Chicken Rice',
        description: 'With chilli and ginger',
        priceCents: 450,
        isAvailable: true,
        imageUrl: '/images/dishes/steamed-chicken-rice.jpg',
        isFeatured: false,
      });
      expect((await store.getStall(stall.id))?.dishes).toEqual([dish]);
    });

    it('returns null for a stall that does not exist', async () => {
      const dish = {
        name: 'Laksa',
        description: '',
        priceCents: 500,
        isAvailable: true,
        imageUrl: null,
      };
      expect(await store.createDish(crypto.randomUUID(), dish)).toBeNull();
      expect(await db.dish.count()).toBe(0);
    });
  });

  describe('updateDish', () => {
    it('changes only the fields that were sent', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      const dish = await addDish(stall.id, 'Chicken Rice', 450);

      expect(await store.updateDish(dish.id, { isAvailable: false })).toMatchObject({
        priceCents: 450,
        isAvailable: false,
      });
      expect(await store.updateDish(dish.id, { priceCents: 500 })).toMatchObject({
        priceCents: 500,
        isAvailable: false,
      });
    });

    it('returns null for a dish that does not exist', async () => {
      expect(await store.updateDish(crypto.randomUUID(), { isAvailable: false })).toBeNull();
    });
  });

  describe('moveDish', () => {
    it('swaps the dish with its neighbour, and the stall list follows', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      const other = await addStall('Maxwell Food Centre', '#01-03');
      const kopi = await store.createDish(stall.id, newDish('Kopi'));
      await store.createDish(stall.id, newDish('Teh'));
      const milo = await store.createDish(stall.id, newDish('Milo'));
      await store.createDish(other.id, newDish('Elsewhere'));
      const names = (detail: { dishes: { name: string }[] } | null) =>
        detail?.dishes.map((d) => d.name);

      expect(names(await store.moveDish(milo!.id, 'up'))).toEqual(['Kopi', 'Milo', 'Teh']);
      expect(names(await store.moveDish(kopi!.id, 'down'))).toEqual(['Milo', 'Kopi', 'Teh']);
      // Already first: unchanged.
      expect(names(await store.moveDish(milo!.id, 'up'))).toEqual(['Milo', 'Kopi', 'Teh']);

      const [listed] = await store.listStalls();
      expect(listed?.previewDishes.map((d) => d.name)).toEqual(['Milo', 'Kopi', 'Teh']);
      expect(names(await store.getStall(other.id))).toEqual(['Elsewhere']);
    });

    it('moves a dish within its own list: featured, or the rest', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      const kopi = await store.createDish(stall.id, newDish('Kopi'));
      const teh = await store.createDish(stall.id, newDish('Teh'));
      const milo = await store.createDish(stall.id, newDish('Milo'));
      await store.setDishFeatured(kopi!.id, true);
      await store.setDishFeatured(milo!.id, true);
      const names = (detail: { dishes: { name: string }[] } | null) =>
        detail?.dishes.map((d) => d.name);

      // Milo moves past Kopi, the featured dish before it, not past Teh.
      expect(names(await store.moveDish(milo!.id, 'up'))).toEqual(['Milo', 'Teh', 'Kopi']);
      // Teh is the only dish that isn't featured: nowhere to go.
      expect(names(await store.moveDish(teh!.id, 'down'))).toEqual(['Milo', 'Teh', 'Kopi']);

      const [listed] = await store.listStalls();
      expect(listed?.previewDishes.map((d) => d.name)).toEqual(['Milo', 'Kopi', 'Teh']);
    });

    it('mends positions that clash', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      // All at position 0, as after the migration on a menu with no order yet.
      for (const name of ['Apple', 'Banana', 'Cherry']) await addDish(stall.id, name);
      const cherry = (await store.getStall(stall.id))!.dishes[2]!;

      const moved = await store.moveDish(cherry.id, 'up');

      expect(moved?.dishes.map((d) => d.name)).toEqual(['Apple', 'Cherry', 'Banana']);
    });

    it('returns null for a dish that does not exist', async () => {
      expect(await store.moveDish(crypto.randomUUID(), 'up')).toBeNull();
    });
  });

  describe('setStallPhoto', () => {
    it("picks one of the stall's dishes with a photo, shown even when sold out", async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      const kopi = await db.dish.create({
        data: { stallId: stall.id, name: 'Kopi', priceCents: 150, imageUrl: '/kopi.jpg' },
      });
      await db.dish.create({
        data: { stallId: stall.id, name: 'Teh', priceCents: 150, imageUrl: '/teh.jpg' },
      });

      expect(await store.setStallPhoto(stall.id, kopi.id)).toMatchObject({ photoDishId: kopi.id });
      await store.updateDish(kopi.id, { isAvailable: false });

      const [listed] = await store.listStalls();
      expect(listed).toMatchObject({ photoDishId: kopi.id, photoUrl: '/kopi.jpg' });
      expect(listed?.previewDishes.map((d) => d.name)).toEqual(['Teh']);

      expect(await store.setStallPhoto(stall.id, null)).toMatchObject({ photoDishId: null });
      expect((await store.listStalls())[0]?.photoUrl).toBe('/teh.jpg');
    });

    it("refuses a dish with no photo, or another stall's", async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      const other = await addStall('Maxwell Food Centre', '#01-03');
      const plain = await addDish(stall.id, 'Plain Rice');
      const elsewhere = await db.dish.create({
        data: { stallId: other.id, name: 'Laksa', priceCents: 600, imageUrl: '/laksa.jpg' },
      });

      expect(await store.setStallPhoto(stall.id, plain.id)).toBe('not-allowed');
      expect(await store.setStallPhoto(stall.id, elsewhere.id)).toBe('not-allowed');
      expect(await store.setStallPhoto(stall.id, crypto.randomUUID())).toBe('not-allowed');
    });

    it('clears when the dish is deleted, and returns null for no such stall', async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      const kopi = await db.dish.create({
        data: { stallId: stall.id, name: 'Kopi', priceCents: 150, imageUrl: '/kopi.jpg' },
      });
      await store.setStallPhoto(stall.id, kopi.id);

      await db.dish.delete({ where: { id: kopi.id } });

      expect((await store.getStall(stall.id))?.photoDishId).toBeNull();
      expect(await store.setStallPhoto(crypto.randomUUID(), null)).toBeNull();
    });
  });

  describe('setDishFeatured', () => {
    it("features up to 3 of a stall's dishes, first in the stall list", async () => {
      const stall = await addStall('Maxwell Food Centre', '#01-02');
      const other = await addStall('Maxwell Food Centre', '#01-03');
      const [a, b, c, d] = await Promise.all(
        ['Apple', 'Banana', 'Cherry', 'Durian'].map((name) => addDish(stall.id, name)),
      );
      // Another stall's featured dish doesn't count towards this one's 3.
      await store.setDishFeatured((await addDish(other.id, 'Elsewhere')).id, true);

      for (const dish of [d!, c!, b!]) {
        expect(await store.setDishFeatured(dish.id, true)).toMatchObject({ isFeatured: true });
      }
      expect(await store.setDishFeatured(a!.id, true)).toBe('too-many');
      // Already featured: not a 4th.
      expect(await store.setDishFeatured(d!.id, true)).toMatchObject({ isFeatured: true });

      const [listed] = await store.listStalls();
      expect(listed?.previewDishes.map((dish) => dish.name)).toEqual([
        'Banana',
        'Cherry',
        'Durian',
      ]);

      await store.setDishFeatured(d!.id, false);
      expect(await store.setDishFeatured(a!.id, true)).toMatchObject({ isFeatured: true });
    });

    it('returns null for a dish that does not exist', async () => {
      expect(await store.setDishFeatured(crypto.randomUUID(), true)).toBeNull();
    });
  });
});
