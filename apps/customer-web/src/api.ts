// Calls to the backend services. In development these go through the Vite
// proxy (see vite.config.ts); a deployed build can point at the real service
// with VITE_MENU_API_URL.
const MENU_API: string = import.meta.env.VITE_MENU_API_URL ?? '/api/menu';

// These match the response schemas in menu-service (src/schemas.ts).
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

// A request that reached the server but got an error status back, so
// screens can tell "not found" (404) apart from "something broke".
export class ApiError extends Error {
  readonly status: number;

  constructor(url: string, status: number) {
    super(`GET ${url} failed with ${status}`);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  // fetch only throws when the network fails; a 404 or 500 still "succeeds",
  // so check the status ourselves.
  if (!res.ok) throw new ApiError(url, res.status);
  return (await res.json()) as T;
}

export async function fetchStalls(): Promise<Stall[]> {
  const body = await getJson<{ stalls: Stall[] }>(`${MENU_API}/stalls`);
  return body.stalls;
}

export function fetchStall(id: string): Promise<StallDetail> {
  return getJson<StallDetail>(`${MENU_API}/stalls/${encodeURIComponent(id)}`);
}
