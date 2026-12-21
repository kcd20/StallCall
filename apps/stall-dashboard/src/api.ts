import type {
  Dish,
  Order,
  OrderStatus,
  StallDetail,
  StallSummary as Stall,
} from '@stallcall/shared';

// Calls to the backend services. In development these go through the Vite
// proxy (see vite.config.ts); a deployed build can point at the real services
// with VITE_MENU_API_URL, VITE_ORDER_API_URL and VITE_LIVE_API_URL.
const MENU_API: string = import.meta.env.VITE_MENU_API_URL ?? '/api/menu';
const ORDER_API: string = import.meta.env.VITE_ORDER_API_URL ?? '/api/order';
const LIVE_API: string = import.meta.env.VITE_LIVE_API_URL ?? '/api/live';

// Every service this app uses, to wake them all at once when it opens (see
// WakeBanner). Their /wake check, because blockers stop /health on Render.
export const WAKE_URLS = [MENU_API, ORDER_API, LIVE_API].map((api) => `${api}/wake`);

// notification-service's stream of changes to this stall's orders.
export function stallStreamUrl(stallId: string): string {
  return `${LIVE_API}/streams/stalls/${encodeURIComponent(stallId)}`;
}

// The shapes the services send and accept. They come from the same Zod schemas
// the services validate with (@stallcall/shared), so a change on either side
// that the other doesn't match fails to compile. Type-only: nothing is added
// to the bundle.
export type { Dish, Order, OrderItem, StallDetail, StallSummary as Stall } from '@stallcall/shared';

// A request that reached the server but got an error status back, so
// screens can tell "not found" (404) apart from "something broke".
export class ApiError extends Error {
  readonly status: number;

  constructor(method: string, url: string, status: number) {
    super(`${method} ${url} failed with ${status}`);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  // fetch only throws when the network fails; a 404 or 500 still "succeeds",
  // so check the status ourselves.
  if (!res.ok) throw new ApiError(init?.method ?? 'GET', url, res.status);
  return (await res.json()) as T;
}

export async function fetchStalls(): Promise<Stall[]> {
  const body = await requestJson<{ stalls: Stall[] }>(`${MENU_API}/stalls`);
  return body.stalls;
}

// The stall with its dishes (for the Menu tab).
export async function fetchStall(id: string): Promise<StallDetail> {
  return withImageUrls(
    await requestJson<StallDetail>(`${MENU_API}/stalls/${encodeURIComponent(id)}`),
  );
}

function withImageUrls(stall: StallDetail): StallDetail {
  return {
    ...stall,
    dishes: stall.dishes.map((dish) => ({ ...dish, imageUrl: resolveImageUrl(dish.imageUrl) })),
  };
}

// menu-service gives either a full URL or a path on itself
// ("/images/dishes/laksa.jpg"); paths are fetched through MENU_API.
function resolveImageUrl(imageUrl: string | null): string | null {
  return imageUrl?.startsWith('/') ? `${MENU_API}${imageUrl}` : imageUrl;
}

// What a stall changes from its tablet (no admin key needed). pauseMinutes:
// stop new orders for that long; 0 takes them again.
export interface StallChanges {
  isOpen?: boolean;
  avgPrepMinutes?: number;
  pauseMinutes?: number;
}

export function updateStall(stallId: string, changes: StallChanges): Promise<Stall> {
  return patchJson<Stall>(`${MENU_API}/stalls/${encodeURIComponent(stallId)}`, changes);
}

// Sold out (false), or back on (true).
export function setDishAvailable(dishId: string, isAvailable: boolean): Promise<Dish> {
  return patchJson<Dish>(`${MENU_API}/dishes/${encodeURIComponent(dishId)}/availability`, {
    isAvailable,
  });
}

// Shown first on the customers' stall list (true), or not (false). menu-service
// answers 409 when the stall already features MAX_FEATURED_DISHES.
export function setDishFeatured(dishId: string, isFeatured: boolean): Promise<Dish> {
  return patchJson<Dish>(`${MENU_API}/dishes/${encodeURIComponent(dishId)}/featured`, {
    isFeatured,
  });
}

// The dish whose photo is the stall's photo on the customers' stall list, or
// none (null). menu-service answers 400 for a dish without a photo.
export function setStallPhoto(stallId: string, dishId: string | null): Promise<Stall> {
  return requestJson<Stall>(`${MENU_API}/stalls/${encodeURIComponent(stallId)}/photo`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ dishId }),
  });
}

// One place earlier (up) or later (down) on the menu customers see. Answers
// with the stall's whole menu in its new order.
export async function moveDish(dishId: string, direction: 'up' | 'down'): Promise<StallDetail> {
  return withImageUrls(
    await requestJson<StallDetail>(`${MENU_API}/dishes/${encodeURIComponent(dishId)}/move`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ direction }),
    }),
  );
}

function patchJson<T>(url: string, body: unknown): Promise<T> {
  return requestJson<T>(url, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// The stall's active orders (paid, not yet collected), newest first: what the
// board shows.
export async function fetchStallOrders(stallId: string): Promise<Order[]> {
  const body = await requestJson<{ orders: Order[] }>(
    `${ORDER_API}/stalls/${encodeURIComponent(stallId)}/orders`,
  );
  return body.orders;
}

// Moves an order to its next status. The server refuses moves its state
// machine doesn't allow, or that clash with a change someone else just made,
// with 409 Conflict.
export function updateOrderStatus(orderId: string, status: OrderStatus): Promise<Order> {
  return requestJson<Order>(`${ORDER_API}/orders/${encodeURIComponent(orderId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
}
