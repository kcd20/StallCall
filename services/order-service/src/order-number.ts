const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const PER_LETTER = 999; // 001..999; "000" is skipped as it reads like "none"

// Turns the database sequence value (1, 2, 3, ...) into a short label that is
// easy to call out at a stall: 1 → A001, 999 → A999, 1000 → B001.
// After Z999 it wraps back to A001, which is why `id`, not this, is unique.
export function formatOrderNumber(sequenceValue: number): string {
  if (!Number.isInteger(sequenceValue) || sequenceValue < 1) {
    throw new RangeError(`Order sequence value must be a positive integer, got ${sequenceValue}`);
  }
  const zeroBased = sequenceValue - 1;
  const letter = LETTERS[Math.floor(zeroBased / PER_LETTER) % LETTERS.length];
  const number = (zeroBased % PER_LETTER) + 1;
  return `${letter}${String(number).padStart(3, '0')}`;
}
