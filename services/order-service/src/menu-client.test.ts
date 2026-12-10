import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMenuClient, MenuServiceError } from './menu-client.js';

const STALL = '11111111-1111-4111-8111-111111111111';
const client = createMenuClient('http://menu.test');

// What menu-service's GET /stalls/:id returns, with a few fields order-service ignores.
const stall = {
  id: STALL,
  name: 'Ah Kow Chicken Rice',
  stallNumber: '#01-05',
  hawkerCentre: 'Maxwell Food Centre',
  cuisine: 'Chicken Rice',
  isOpen: true,
  avgPrepMinutes: 5,
  dishes: [
    {
      id: '22222222-2222-4222-8222-222222222222',
      name: 'Half Chicken',
      description: 'Serves 2-3',
      priceCents: 1800,
      isAvailable: true,
      imageUrl: null,
    },
  ],
};

function answer(body: unknown, status = 200) {
  const fetch = vi.fn<(url: string) => Promise<Response>>(async () =>
    Response.json(body, { status }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('menu-service client', () => {
  it('asks for the stall and keeps only what order-service needs', async () => {
    const fetch = answer(stall);

    expect(await client.getStall(STALL)).toEqual({
      id: STALL,
      name: 'Ah Kow Chicken Rice',
      isOpen: true,
      pausedUntil: null,
      dishes: [
        {
          id: '22222222-2222-4222-8222-222222222222',
          name: 'Half Chicken',
          priceCents: 1800,
          isAvailable: true,
        },
      ],
    });
    expect(fetch.mock.calls[0]![0]).toBe(`http://menu.test/stalls/${STALL}`);
  });

  it("keeps a stall's pause, and reads a menu-service from before pausing as not paused", async () => {
    answer({ ...stall, pausedUntil: '2026-12-10T05:00:00.000Z' });
    expect((await client.getStall(STALL))?.pausedUntil).toBe('2026-12-10T05:00:00.000Z');

    // `stall` has no pausedUntil at all, as an older menu-service sends.
    answer(stall);
    expect((await client.getStall(STALL))?.pausedUntil).toBeNull();
  });

  it('returns null for a stall that does not exist', async () => {
    answer({ statusCode: 404, message: 'Stall not found' }, 404);

    expect(await client.getStall(STALL)).toBeNull();
  });

  it('throws MenuServiceError when menu-service fails', async () => {
    answer({ statusCode: 500 }, 500);

    await expect(client.getStall(STALL)).rejects.toThrow(MenuServiceError);
  });

  it('throws MenuServiceError when menu-service cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

    await expect(client.getStall(STALL)).rejects.toThrow("Couldn't reach menu-service");
  });

  it('throws MenuServiceError when the answer has an unexpected shape', async () => {
    answer({ ...stall, dishes: [{ id: 'not-a-uuid' }] });

    await expect(client.getStall(STALL)).rejects.toThrow(/unexpected shape/);
  });
});
