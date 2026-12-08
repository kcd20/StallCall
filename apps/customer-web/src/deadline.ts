// A checkout must be paid for by its expiresAt; after that order-service
// cancels its unpaid orders (a few minutes later) and sets expiredAt.

// e.g. "5:42 pm". Always Singapore time, where every stall is, whatever the
// phone is set to.
export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-SG', {
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Singapore',
  });
}

// Too late to pay: the deadline has passed, or the orders were already
// cancelled for it.
export function isPastDeadline(
  checkout: { expiresAt: string; expiredAt: string | null },
  now: number,
): boolean {
  return checkout.expiredAt !== null || now >= Date.parse(checkout.expiresAt);
}
