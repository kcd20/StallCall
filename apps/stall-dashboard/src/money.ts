// "S$14.00" from 1400 (SGD, integer cents).
export function formatPrice(cents: number): string {
  return `S$${(cents / 100).toFixed(2)}`;
}
