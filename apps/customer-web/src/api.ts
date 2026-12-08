import type { OrderStatus } from '@stallcall/shared';

// Calls to the backend services. In development these go through the Vite
// proxy (see vite.config.ts); a deployed build can point at the real services
// with VITE_MENU_API_URL, VITE_ORDER_API_URL and VITE_LIVE_API_URL.
const MENU_API: string = import.meta.env.VITE_MENU_API_URL ?? '/api/menu';
const ORDER_API: string = import.meta.env.VITE_ORDER_API_URL ?? '/api/order';
const LIVE_API: string = import.meta.env.VITE_LIVE_API_URL ?? '/api/live';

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
  orders: Order[]; // one per stall
}

// What POST /checkouts takes: one entry per stall. No totals: the server
// works those out.
export interface NewCheckout {
  customerName: string;
  orders: {
    stallId: string;
    items: Pick<OrderItem, 'dishId' | 'dishName' | 'unitPriceCents' | 'quantity'>[];
  }[];
}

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
  return requestJson<Checkout>(`${ORDER_API}/checkouts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(checkout),
  });
}

export function fetchCheckout(id: string): Promise<Checkout> {
  return requestJson<Checkout>(`${ORDER_API}/checkouts/${encodeURIComponent(id)}`);
}
