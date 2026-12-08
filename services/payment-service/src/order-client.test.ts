import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOrderClient, OrderServiceError } from './order-client.js';

const CHECKOUT = '22222222-2222-4222-8222-222222222222';
const client = createOrderClient('http://orders.test');

// What order-service's GET /checkouts/:id returns, trimmed to a few fields.
const checkout = {
  id: CHECKOUT,
  totalCents: 2050,
  createdAt: '2026-12-08T04:30:00.000Z',
  expiresAt: '2026-12-08T04:45:00.000Z',
  expiredAt: null,
  orders: [{ id: 'o1', status: 'PENDING_PAYMENT', orderNumber: 'A001' }],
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

describe('order-service client', () => {
  it('asks for the checkout and keeps only what payment-service needs', async () => {
    const fetch = answer(checkout);

    expect(await client.getCheckout(CHECKOUT)).toEqual({
      id: CHECKOUT,
      totalCents: 2050,
      expiresAt: '2026-12-08T04:45:00.000Z',
      orders: [{ status: 'PENDING_PAYMENT' }],
    });
    expect(fetch.mock.calls[0]![0]).toBe(`http://orders.test/checkouts/${CHECKOUT}`);
  });

  it('returns null for a checkout that does not exist', async () => {
    answer({ statusCode: 404, error: 'Not Found', message: 'Checkout not found' }, 404);

    expect(await client.getCheckout(CHECKOUT)).toBeNull();
  });

  it('throws OrderServiceError when order-service fails', async () => {
    answer({ statusCode: 500 }, 500);

    await expect(client.getCheckout(CHECKOUT)).rejects.toThrow(OrderServiceError);
  });

  it('throws OrderServiceError when order-service cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));

    await expect(client.getCheckout(CHECKOUT)).rejects.toThrow("Couldn't reach order-service");
  });

  it('throws OrderServiceError when the answer has an unexpected shape', async () => {
    answer({ ...checkout, totalCents: 'lots' });

    await expect(client.getCheckout(CHECKOUT)).rejects.toThrow(/unexpected shape/);
  });
});
