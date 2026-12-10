import type { Stall } from './api.ts';

export interface StallState {
  // Can a customer order from it right now?
  takingOrders: boolean;
  // When a busy stall's pause ends (ISO 8601); null when it isn't paused.
  pausedUntil: string | null;
}

// Whether a stall takes new orders at `now`: it must be open, and not have
// paused new orders (a pause that has ended doesn't count).
export function stallState(stall: Pick<Stall, 'isOpen' | 'pausedUntil'>, now: number): StallState {
  const paused = stall.pausedUntil !== null && Date.parse(stall.pausedUntil) > now;
  return {
    takingOrders: stall.isOpen && !paused,
    pausedUntil: stall.isOpen && paused ? stall.pausedUntil : null,
  };
}
