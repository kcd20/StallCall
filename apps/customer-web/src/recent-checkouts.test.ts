import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  forgetCheckout,
  KEEP_FOR_MS,
  recentCheckouts,
  rememberCheckout,
} from './recent-checkouts.ts';

const T = Date.parse('2026-12-08T04:00:00.000Z');
const ids = () => recentCheckouts(T).map((checkout) => checkout.id);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('recent checkouts', () => {
  it('remembers checkouts placed on this device, newest first', () => {
    rememberCheckout('first', T - 2000);
    rememberCheckout('second', T - 1000);

    expect(recentCheckouts(T)).toEqual([
      { id: 'second', placedAt: T - 1000 },
      { id: 'first', placedAt: T - 2000 },
    ]);
  });

  it('keeps the 5 newest', () => {
    for (let i = 1; i <= 7; i++) rememberCheckout(`c${i}`, T - (8 - i) * 1000);

    expect(ids()).toEqual(['c7', 'c6', 'c5', 'c4', 'c3']);
  });

  it('forgets checkouts once they are 12 hours old', () => {
    rememberCheckout('old', T - KEEP_FOR_MS);
    rememberCheckout('today', T - KEEP_FOR_MS + 1);

    expect(ids()).toEqual(['today']);
  });

  it('remembers the same checkout once', () => {
    rememberCheckout('same', T - 2000);
    rememberCheckout('same', T - 1000);

    expect(recentCheckouts(T)).toEqual([{ id: 'same', placedAt: T - 1000 }]);
  });

  it('can forget one', () => {
    rememberCheckout('keep', T - 2000);
    rememberCheckout('gone', T - 1000);

    forgetCheckout('gone');

    expect(ids()).toEqual(['keep']);
  });

  it('remembers nothing, rather than breaking, when storage holds something odd', () => {
    localStorage.setItem('stallcall.recentCheckouts', '{not json');
    expect(ids()).toEqual([]);

    localStorage.setItem(
      'stallcall.recentCheckouts',
      JSON.stringify([{ id: 'ok', placedAt: T }, { id: 7 }, 'junk']),
    );
    expect(ids()).toEqual(['ok']);
  });

  it('carries on when storage refuses to save (e.g. private browsing)', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('QuotaExceededError');
    });

    expect(() => rememberCheckout('lost', T)).not.toThrow();
    expect(ids()).toEqual([]);
  });
});
