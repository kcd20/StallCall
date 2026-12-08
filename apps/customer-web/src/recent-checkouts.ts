// The checkouts placed on this device, so a customer who closes the app can
// find their orders again (there are no accounts yet). Kept in the browser's
// localStorage: newest first, at most MAX_KEPT, forgotten after KEEP_FOR_MS.

const STORAGE_KEY = 'stallcall.recentCheckouts';
const MAX_KEPT = 5;
// Long enough for a meal; old orders don't need finding again.
export const KEEP_FOR_MS = 12 * 60 * 60_000;

export interface RecentCheckout {
  id: string;
  placedAt: number; // ms since 1970, from this device's clock
}

// The remembered checkouts still worth showing, newest first.
export function recentCheckouts(now = Date.now()): RecentCheckout[] {
  return read().filter((checkout) => now - checkout.placedAt < KEEP_FOR_MS);
}

export function rememberCheckout(id: string, now = Date.now()): void {
  const others = recentCheckouts(now).filter((checkout) => checkout.id !== id);
  write([{ id, placedAt: now }, ...others].slice(0, MAX_KEPT));
}

// e.g. order-service no longer knows it.
export function forgetCheckout(id: string): void {
  write(read().filter((checkout) => checkout.id !== id));
}

// localStorage can be missing or refuse (some private browsing modes), and
// what's in it may have been written by an older version: never let that
// break the app, just remember nothing.
function read(): RecentCheckout[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentCheckout =>
        typeof item?.id === 'string' && typeof item?.placedAt === 'number',
    );
  } catch {
    return [];
  }
}

function write(checkouts: RecentCheckout[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(checkouts));
  } catch {
    // Storage is full or blocked: the orders can't be found again from this
    // device, but everything else works.
  }
}
