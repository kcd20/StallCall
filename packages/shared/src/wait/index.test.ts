import { describe, expect, it } from 'vitest';
import { estimatedWaitMinutes } from './index.js';

describe('estimatedWaitMinutes', () => {
  it('is the prep time, plus a minute for every order in the queue', () => {
    expect(estimatedWaitMinutes(8, 0)).toBe(8);
    expect(estimatedWaitMinutes(8, 5)).toBe(13);
  });
});
