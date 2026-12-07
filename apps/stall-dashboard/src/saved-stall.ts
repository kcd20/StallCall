// The stall this tablet belongs to, remembered in the browser so staff pick
// it once. Each tablet keeps its own choice.
// TODO(auth): replace with the stall of the signed-in owner.
const KEY = 'stallcall.dashboard.stallId';

// localStorage can throw (e.g. storage disabled); then nothing is remembered.
export function getSavedStallId(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function saveStallId(stallId: string): void {
  try {
    localStorage.setItem(KEY, stallId);
  } catch {
    // Not remembered; staff will be asked again next time.
  }
}

export function forgetStallId(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
