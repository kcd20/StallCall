import type {
  Checkout,
  MockOutcome,
  NewCheckout,
  Order,
  Payment,
  StallDetail,
  StallListItem,
} from '@stallcall/shared';

// Calls to the backend services. In development these go through the Vite
// proxy (see vite.config.ts); a deployed build can point at the real services
// with VITE_MENU_API_URL, VITE_ORDER_API_URL, VITE_PAYMENT_API_URL and
// VITE_LIVE_API_URL.
const MENU_API: string = import.meta.env.VITE_MENU_API_URL ?? '/api/menu';
const ORDER_API: string = import.meta.env.VITE_ORDER_API_URL ?? '/api/order';
const PAYMENT_API: string = import.meta.env.VITE_PAYMENT_API_URL ?? '/api/payment';
const LIVE_API: string = import.meta.env.VITE_LIVE_API_URL ?? '/api/live';

// Every service this app uses, to wake them all at once when it opens (see
// WakeBanner). Their /wake check, because blockers stop /health on Render.
export const WAKE_URLS = [MENU_API, ORDER_API, PAYMENT_API, LIVE_API].map((api) => `${api}/wake`);

// notification-service's streams of changes to a checkout's or an order's status.
export function checkoutStreamUrl(checkoutId: string): string {
  return `${LIVE_API}/streams/checkouts/${encodeURIComponent(checkoutId)}`;
}

export function orderStreamUrl(orderId: string): string {
  return `${LIVE_API}/streams/orders/${encodeURIComponent(orderId)}`;
}

// The shapes the services send and accept. They come from the same Zod schemas
// the services validate with (@stallcall/shared), so a change on either side
// that the other doesn't match fails to compile. Type-only: nothing is added
// to the bundle.
export type {
  Checkout,
  Dish,
  NewCheckout, // POST /checkouts: dish ids and quantities, no prices
  Order,
  OrderItem,
  Payment,
  StallDetail,
  StallListItem,
  StallSummary as Stall,
} from '@stallcall/shared';

// A request that reached the server but got an error status back, so
// screens can tell "not found" (404) apart from "something broke".
// `serverMessage` is the service's own explanation, when it sent one, e.g.
// "This checkout is already paid".
export class ApiError extends Error {
  readonly status: number;
  readonly serverMessage: string | null;

  constructor(method: string, url: string, status: number, serverMessage: string | null = null) {
    super(`${method} ${url} failed with ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.serverMessage = serverMessage;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  // fetch only throws when the network fails; a 404 or 500 still "succeeds",
  // so check the status ourselves.
  if (!res.ok) {
    const method = init?.method ?? 'GET';
    throw new ApiError(method, url, res.status, await errorMessage(res));
  }
  return (await res.json()) as T;
}

// Our services answer errors with { statusCode, error, message }.
async function errorMessage(res: Response): Promise<string | null> {
  try {
    const body: unknown = await res.json();
    const message = (body as { message?: unknown } | null)?.message;
    return typeof message === 'string' ? message : null;
  } catch {
    return null; // not JSON, e.g. a proxy's error page
  }
}

function postJson<T>(url: string, body: unknown): Promise<T> {
  return requestJson<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// The menu preview and the stall photo are newer than the stall list: a
// menu-service deployed before them sends none, and the cards make do.
type NewerFields = 'previewDishes' | 'fromPriceCents' | 'photoUrl' | 'photoDishId';
type StallListResponse = {
  stalls: (Omit<StallListItem, NewerFields> & Partial<Pick<StallListItem, NewerFields>>)[];
};

export async function fetchStalls(): Promise<StallListItem[]> {
  const body = await requestJson<StallListResponse>(`${MENU_API}/stalls`);
  return body.stalls.map((stall) => {
    const previewDishes = stall.previewDishes ?? [];
    // Without photoUrl: the first preview dish's photo, as menu-service now does.
    const photoUrl =
      stall.photoUrl ?? previewDishes.find((dish) => dish.imageUrl)?.imageUrl ?? null;
    return {
      ...stall,
      photoDishId: stall.photoDishId ?? null,
      fromPriceCents: stall.fromPriceCents ?? null,
      photoUrl: resolveImageUrl(photoUrl),
      previewDishes: previewDishes.map((dish) => ({
        ...dish,
        imageUrl: resolveImageUrl(dish.imageUrl),
      })),
    };
  });
}

export async function fetchStall(id: string): Promise<StallDetail> {
  const stall = await requestJson<StallDetail>(`${MENU_API}/stalls/${encodeURIComponent(id)}`);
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

// How many orders each stall has waiting (received or being prepared). A
// stall that isn't in the map has none.
export async function fetchQueues(): Promise<Map<string, number>> {
  const { queues } = await requestJson<{ queues: { stallId: string; ordersInQueue: number }[] }>(
    `${ORDER_API}/queues`,
  );
  return new Map(queues.map((queue) => [queue.stallId, queue.ordersInQueue]));
}

// How many of its stall's waiting orders are ahead of this order.
export async function fetchOrdersAhead(orderId: string): Promise<number> {
  const { ordersAhead } = await requestJson<{ ordersAhead: number }>(
    `${ORDER_API}/orders/${encodeURIComponent(orderId)}/queue`,
  );
  return ordersAhead;
}

export function fetchOrder(id: string): Promise<Order> {
  return requestJson<Order>(`${ORDER_API}/orders/${encodeURIComponent(id)}`);
}

export function placeCheckout(checkout: NewCheckout): Promise<Checkout> {
  return postJson<Checkout>(`${ORDER_API}/checkouts`, checkout);
}

export function fetchCheckout(id: string): Promise<Checkout> {
  return requestJson<Checkout>(`${ORDER_API}/checkouts/${encodeURIComponent(id)}`);
}

// Starts paying for a checkout, or carries on with its pending payment if it
// already has one (safe to call again). payment-service works out the amount.
export function startPayment(checkoutId: string): Promise<Payment> {
  return postJson<Payment>(`${PAYMENT_API}/payments`, { checkoutId });
}

// The mock provider's stand-in for a card form: pay or decline. No real money moves.
export function finishMockPayment(paymentId: string, outcome: MockOutcome): Promise<Payment> {
  return postJson<Payment>(`${PAYMENT_API}/payments/${encodeURIComponent(paymentId)}/mock-result`, {
    outcome,
  });
}
