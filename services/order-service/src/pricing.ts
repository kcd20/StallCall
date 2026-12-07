// The order total is always worked out here, on the server, never taken from
// the client: otherwise anyone could send { totalCents: 1 } for a feast.
// All amounts are integer cents, so there is no floating-point rounding.
export function calculateTotalCents(
  items: ReadonlyArray<{ unitPriceCents: number; quantity: number }>,
): number {
  return items.reduce((total, item) => total + item.unitPriceCents * item.quantity, 0);
}
