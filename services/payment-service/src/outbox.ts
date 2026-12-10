import type { OutboxTable } from '@stallcall/shared/outbox';
import type { Db } from './db.js';

// payment-service's outbox table (OutboxEvent in schema.prisma), for the
// shared relay and clean-up in @stallcall/shared/outbox.
export function createOutboxTable(db: Db): OutboxTable {
  return {
    async pending(limit) {
      return db.outboxEvent.findMany({
        where: { publishedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: limit,
        select: { id: true, payload: true },
      });
    },

    async markSent(id) {
      await db.outboxEvent.update({ where: { id }, data: { publishedAt: new Date() } });
    },

    async recordFailure(id, reason) {
      await db.outboxEvent.update({
        where: { id },
        data: { attempts: { increment: 1 }, lastError: reason },
      });
    },

    deleteSentBefore(cutoff, limit) {
      return db.$executeRaw`
        DELETE FROM payments.outbox_events
        WHERE id IN (
          SELECT id FROM payments.outbox_events
          WHERE published_at < ${cutoff}
          LIMIT ${limit}
        )`;
    },
  };
}
