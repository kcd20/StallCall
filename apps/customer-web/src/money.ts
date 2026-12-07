// Prices travel as integer cents (450); people read dollars ("S$4.50").
export function formatPrice(cents: number): string {
  return `S$${(cents / 100).toFixed(2)}`;
}
