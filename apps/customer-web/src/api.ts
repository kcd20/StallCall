import type { OrderStatus } from '@stallcall/shared';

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

// These match the schemas in menu-service and order-service (src/schemas.ts).
// TODO(shared types): import them from @stallcall/shared instead of copying.
export interface Stall {
  id: string;
  name: string;
  stallNumber: string;
  hawkerCentre: string;
  cuisine: string;
  isOpen: boolean;
  avgPrepMinutes: number;
}

export interface Dish {
  id: string;
  name: string;
  description: string;
  priceCents: number;
  isAvailable: boolean;
  imageUrl: string | null;
}

export interface StallDetail extends Stall {
  dishes: Dish[];
}

export interface OrderItem {
  id: string;
  dishId: string;
  dishName: string;
  unitPriceCents: number;
  quantity: number;
  notes: string;
}

export interface Order {
  id: string;
  checkoutId: string | null; // the checkout it was placed in, if any
  orderNumber: string; // "A001"
  stallId: string;
  customerName: string;
  status: OrderStatus;
  totalCents: number; // worked out by order-service
  createdAt: string; // ISO 8601, UTC
  updatedAt: string;
  items: OrderItem[];
}

// Several stalls' orders, placed and paid for together.
export interface Checkout {
  id: string;
  totalCents: number; // what the customer pays: the sum of its orders
  createdAt: string;
  expiresAt: string; // pay by this time, or the orders are cancelled
  expiredAt: string | null; // when they were cancelled for not being paid in time
  orders: Order[]; // one per stall
}

// One attempt to pay for a checkout (payment-service). A declined one is
// FAILED; paying again starts a new attempt.
export interface Payment {
  id: string;
  checkoutId: string;
  provider: string; // "mock" for now
  amountCents: number; // the checkout's total, from order-service
  currency: 'SGD';
  status: 'PENDING' | 'SUCCEEDED' | 'FAILED';
  failureReason: string | null; // e.g. "Card declined" or "Checkout expired"
  expiresAt: string; // finish by this time (the checkout's), or it fails
  createdAt: string;
  updatedAt: string;
}

// What POST /checkouts takes: one entry per stall, and which dishes and how
// many. No names, prices or totals: order-service takes those from the menu.
export interface NewCheckout {
  customerName: string;
  orders: {
    stallId: string;
    items: Pick<OrderItem, 'dishId' | 'quantity'>[];
  }[];
}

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

export async function fetchStalls(): Promise<Stall[]> {
  const body = await requestJson<{ stalls: Stall[] }>(`${MENU_API}/stalls`);
  return body.stalls;
}

export async function fetchStall(id: string): Promise<StallDetail> {
  const stall = await requestJson<StallDetail>(`${MENU_API}/stalls/${encodeURIComponent(id)}`);
  return {
    ...stall,
    dishes: stall.dishes.map((dish) => ({ ...dish, imageUrl: resolveImageUrl(dish.imageUrl) })),
  };
}

// menu-service gives either a full URL or a path on itself
// ("/images/dishes/laksa.svg"); paths are fetched through MENU_API.
function resolveImageUrl(imageUrl: string | null): string | null {
  return imageUrl?.startsWith('/') ? `${MENU_API}${imageUrl}` : imageUrl;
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
export function finishMockPayment(paymentId: string, outcome: 'pay' | 'decline'): Promise<Payment> {
  return postJson<Payment>(`${PAYMENT_API}/payments/${encodeURIComponent(paymentId)}/mock-result`, {
    outcome,
  });
}
