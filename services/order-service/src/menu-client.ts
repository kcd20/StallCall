import { MenuServiceStallSchema, type MenuServiceStall } from './schemas.js';

// menu-service couldn't be reached or answered strangely. The routes turn this
// into 503: the customer can try again shortly.
export class MenuServiceError extends Error {}

// What order-service asks menu-service. Routes depend on this interface, so
// tests can pass a fake.
export interface MenuClient {
  // The stall with its dishes, or null when no stall has this id.
  getStall(id: string): Promise<MenuServiceStall | null>;
}

// Asks menu-service over REST (ADR 0001: synchronous reads are fine when the
// caller needs an answer now). The timeout allows for a free-tier service
// waking up.
export function createMenuClient(baseUrl: string, timeoutMs = 20_000): MenuClient {
  return {
    async getStall(id) {
      let res: Response;
      try {
        res = await fetch(`${baseUrl}/stalls/${encodeURIComponent(id)}`, {
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        throw new MenuServiceError("Couldn't reach menu-service", { cause: err });
      }
      if (res.status === 404) return null;
      if (!res.ok) throw new MenuServiceError(`menu-service answered ${res.status}`);

      const parsed = MenuServiceStallSchema.safeParse(await res.json());
      if (!parsed.success) {
        throw new MenuServiceError('menu-service sent a stall in an unexpected shape', {
          cause: parsed.error,
        });
      }
      return parsed.data;
    },
  };
}
