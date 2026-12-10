import { describe, expect, it } from 'vitest';
import { stallState } from './stall-state.ts';

const NOW = Date.parse('2026-12-10T04:30:00.000Z');
const LATER = '2026-12-10T04:45:00.000Z';
const EARLIER = '2026-12-10T04:15:00.000Z';

describe('stallState', () => {
  it('takes orders when open and not paused', () => {
    expect(stallState({ isOpen: true, pausedUntil: null }, NOW)).toEqual({
      takingOrders: true,
      pausedUntil: null,
    });
  });

  it('takes no orders while paused, and says until when', () => {
    expect(stallState({ isOpen: true, pausedUntil: LATER }, NOW)).toEqual({
      takingOrders: false,
      pausedUntil: LATER,
    });
  });

  it('takes orders again once the pause has ended', () => {
    expect(stallState({ isOpen: true, pausedUntil: EARLIER }, NOW).takingOrders).toBe(true);
  });

  it('is simply closed when closed, paused or not', () => {
    expect(stallState({ isOpen: false, pausedUntil: LATER }, NOW)).toEqual({
      takingOrders: false,
      pausedUntil: null,
    });
  });
});
