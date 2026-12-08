import type { OrderStatus } from '@stallcall/shared';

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

// These match the response schemas in menu-service and order-service.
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

export interface OrderItem {
  id: string;
  dishId: string;
  dishName: string;
  unitPriceCents: number;
  quantity: number;
  notes: string; // e.g. "no chilli"; empty when none
}

export interface Order {
  id: string;
  checkoutId: string | null;
  orderNumber: string; // "A001", called out at the counter
  stallId: string;
  customerName: string;
  status: OrderStatus;
  totalCents: number;
  createdAt: string; // ISO 8601, UTC
  updatedAt: string; // last status change
  items: OrderItem[];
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

export function fetchStall(id: string): Promise<Stall> {
  return requestJson<Stall>(`${MENU_API}/stalls/${encodeURIComponent(id)}`);
}

// Every order for the stall, newest first.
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
