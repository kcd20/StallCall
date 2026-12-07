import { ORDER_STATUSES } from '@stallcall/shared';
import { describe, expect, it } from 'vitest';
import { OrderStatus as DbOrderStatus } from './generated/prisma/enums.js';

describe('database schema', () => {
  // The Postgres enum (prisma/schema.prisma) and the shared list are written
  // separately; this fails if one gains or loses a status without the other.
  it('has exactly the order statuses from @stallcall/shared', () => {
    expect(Object.values(DbOrderStatus)).toEqual([...ORDER_STATUSES]);
  });
});
