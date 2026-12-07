// Calls to the backend services. In development these go through the Vite
// proxy (see vite.config.ts); a deployed build can point at the real services
// with VITE_MENU_API_URL and VITE_ORDER_API_URL.
const MENU_API: string = import.meta.env.VITE_MENU_API_URL ?? '/api/menu';

// Matches StallSummarySchema in menu-service.
// TODO(shared types): import this from @stallcall/shared instead of copying it.
export interface Stall {
  id: string;
  name: string;
  stallNumber: string;
  hawkerCentre: string;
  cuisine: string;
  isOpen: boolean;
  avgPrepMinutes: number;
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
