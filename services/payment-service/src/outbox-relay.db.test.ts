import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from './db.js';
import { createOutboxRelay, sendPending, type OutboxRelay } from '@stallcall/shared/outbox';
import { PaymentEventSchema, type EventPublisher, type PaymentEvent } from './events.js';
import { createOutboxTable } from './outbox.js';
import { createTestDb, emptyTables, hasTestDb } from './test-db.js';

// Runs the shared relay against payment-service's real outbox table in Postgres. RabbitMQ is a fake
// here (it can be told to fail); events.rabbit.test.ts covers the real one.

function event(): PaymentEvent {
  return {
    type: 'PaymentSucceeded',
    eventId: crypto.randomUUID(),
    occurredAt: new Date().toISOString(),
    checkoutId: crypto.randomUUID(),
    paymentId: crypto.randomUUID(),
    amountCents: 2050,
    currency: 'SGD',
  };
}

// A stand-in for RabbitMQ that records what it gets, or refuses while `down`.
function fakeRabbit() {
  const sent: PaymentEvent[] = [];
  const rabbit = {
    sent,
    down: false as boolean,
    publish: vi.fn(async (e: PaymentEvent) => {
      if (rabbit.down) throw new Error('channel aquisition timed out');
      sent.push(e);
    }),
  } satisfies EventPublisher & { sent: PaymentEvent[]; down: boolean };
  return rabbit;
}

const quietLog = { info: () => {}, warn: () => {}, error: () => {} };

describe.skipIf(!hasTestDb)('outbox relay (Postgres)', () => {
  let db: Db;

  beforeAll(() => {
    db = createTestDb();
  });

  beforeEach(() => emptyTables(db));

  afterAll(() => db.$disconnect());

  // Saves events to the outbox one millisecond apart, in the order given.
  async function queue(...events: PaymentEvent[]) {
    const start = Date.now();
    for (const [i, e] of events.entries()) {
      await db.outboxEvent.create({
        data: { id: e.eventId, type: e.type, payload: e, createdAt: new Date(start + i) },
      });
    }
  }

  const outbox = () => ({ table: createOutboxTable(db), schema: PaymentEventSchema });
  // One round of sending, as the relay does it.
  const send = (rabbit: EventPublisher, batchSize?: number) =>
    sendPending(createOutboxTable(db), PaymentEventSchema, rabbit, batchSize);

  const unsent = () => db.outboxEvent.count({ where: { publishedAt: null } });

  describe('sendPending', () => {
    it('sends unsent events oldest first and marks them sent', async () => {
      const rabbit = fakeRabbit();
      const first = event();
      const second: PaymentEvent = { ...event(), type: 'PaymentFailed', reason: 'Card declined' };
      await queue(first, second);

      expect(await send(rabbit)).toEqual({ sent: 2 });

      expect(rabbit.sent).toEqual([first, second]);
      expect(await unsent()).toBe(0);
    });

    it('does not send an event twice', async () => {
      const rabbit = fakeRabbit();
      await queue(event());
      await send(rabbit);

      expect(await send(rabbit)).toEqual({ sent: 0 });
      expect(rabbit.publish).toHaveBeenCalledOnce();
    });

    it('stops at a failed send, keeps the rest waiting in order, and sends them later', async () => {
      const rabbit = fakeRabbit();
      const first = event();
      const second = event();
      await queue(first, second);
      rabbit.down = true;

      const result = await send(rabbit);

      expect(result).toEqual({ sent: 0, error: expect.any(Error) });
      // Only the first was tried; the second didn't overtake it.
      expect(rabbit.publish).toHaveBeenCalledOnce();
      expect(await db.outboxEvent.findUnique({ where: { id: first.eventId } })).toMatchObject({
        publishedAt: null,
        attempts: 1,
        lastError: 'channel aquisition timed out',
      });
      expect(await unsent()).toBe(2);

      rabbit.down = false;
      expect(await send(rabbit)).toEqual({ sent: 2 });
      expect(rabbit.sent).toEqual([first, second]);
    });

    it('skips an event that breaks the contract, without holding up the rest', async () => {
      const rabbit = fakeRabbit();
      const good = event();
      await db.outboxEvent.create({
        data: {
          id: crypto.randomUUID(),
          type: 'PaymentSucceeded',
          payload: { type: 'PaymentSucceeded' },
          createdAt: new Date(Date.now() - 1000),
        },
      });
      await queue(good);

      expect(await send(rabbit)).toEqual({ sent: 1 });

      expect(rabbit.sent).toEqual([good]);
      const [broken] = await db.outboxEvent.findMany({ where: { publishedAt: null } });
      expect(broken).toMatchObject({ attempts: 1, lastError: expect.any(String) });
    });

    it('sends at most one batch per round', async () => {
      const rabbit = fakeRabbit();
      await queue(event(), event(), event());

      expect(await send(rabbit, 2)).toEqual({ sent: 2 });
      expect(await unsent()).toBe(1);
    });
  });

  describe('createOutboxRelay', () => {
    let relay: OutboxRelay | undefined;

    afterEach(async () => {
      await relay?.stop();
      relay = undefined;
    });

    async function eventually(check: () => Promise<boolean>) {
      for (let i = 0; i < 100; i++) {
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      throw new Error('Timed out waiting');
    }

    it('sends what is waiting as soon as it starts', async () => {
      const rabbit = fakeRabbit();
      await queue(event());
      relay = createOutboxRelay({ ...outbox(), events: rabbit, log: quietLog, intervalMs: 60_000 });

      relay.start();

      await eventually(async () => (await unsent()) === 0);
    });

    it('sends a new event straight away when nudged, without waiting for the timer', async () => {
      const rabbit = fakeRabbit();
      relay = createOutboxRelay({ ...outbox(), events: rabbit, log: quietLog, intervalMs: 60_000 });
      relay.start();
      // Let the first (empty) round finish; the next isn't due for a minute.
      await new Promise((resolve) => setTimeout(resolve, 200));
      await queue(event());

      relay.nudge();

      await eventually(async () => (await unsent()) === 0);
    });

    it('keeps retrying while RabbitMQ is down and sends once it is back', async () => {
      const rabbit = fakeRabbit();
      rabbit.down = true;
      const warn = vi.fn();
      await queue(event());
      relay = createOutboxRelay({
        ...outbox(),
        events: rabbit,
        log: { ...quietLog, warn },
        intervalMs: 10,
      });

      relay.start();
      await eventually(async () => rabbit.publish.mock.calls.length >= 3);
      rabbit.down = false;

      await eventually(async () => (await unsent()) === 0);
      // Warned once, not on every failed round.
      expect(warn).toHaveBeenCalledOnce();
    });

    it('works through a backlog bigger than one batch without waiting for the timer', async () => {
      const rabbit = fakeRabbit();
      await queue(event(), event(), event(), event(), event());
      relay = createOutboxRelay({
        ...outbox(),
        events: rabbit,
        log: quietLog,
        intervalMs: 60_000,
        batchSize: 2,
      });

      relay.start();

      await eventually(async () => (await unsent()) === 0);
      expect(rabbit.sent).toHaveLength(5);
    });

    it('sends nothing after it is stopped', async () => {
      const rabbit = fakeRabbit();
      relay = createOutboxRelay({ ...outbox(), events: rabbit, log: quietLog, intervalMs: 10 });
      relay.start();
      await relay.stop();
      await queue(event());

      relay.nudge();
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(rabbit.publish).not.toHaveBeenCalled();
    });
  });
});
