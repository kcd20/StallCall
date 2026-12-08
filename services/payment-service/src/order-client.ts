import { OrderServiceCheckoutSchema, type OrderServiceCheckout } from './schemas.js';

// order-service couldn't be reached or answered strangely. The routes turn
// this into 503: the customer can try again shortly.
export class OrderServiceError extends Error {}

// What payment-service asks order-service. Routes depend on this interface, so
// tests can pass a fake.
export interface OrderClient {
  // null when no checkout has this id.
  getCheckout(id: string): Promise<OrderServiceCheckout | null>;
}

// Asks order-service over REST (ADR 0001: synchronous reads are fine when the
// caller needs an answer now).
export function createOrderClient(baseUrl: string): OrderClient {
  return {
    async getCheckout(id) {
      let res: Response;
      try {
        res = await fetch(`${baseUrl}/checkouts/${encodeURIComponent(id)}`, {
          signal: AbortSignal.timeout(5000),
        });
      } catch (err) {
        throw new OrderServiceError("Couldn't reach order-service", { cause: err });
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new OrderServiceError(`order-service answered ${res.status}`);

      const parsed = OrderServiceCheckoutSchema.safeParse(await res.json());
      if (!parsed.success) {
        throw new OrderServiceError('order-service sent a checkout in an unexpected shape', {
          cause: parsed.error,
        });
      }
      return parsed.data;
    },
  };
}
