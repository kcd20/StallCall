import {
  createOutboxCleanup,
  createOutboxRelay,
  DEFAULT_RETENTION_DAYS,
} from '@stallcall/shared/outbox';
import { z } from 'zod';
import { buildApp, DEFAULT_BOARD_WINDOW_HOURS, DEFAULT_PAY_WITHIN_MINUTES } from './app.js';
import { createCheckoutExpiry, DEFAULT_EXPIRY_GRACE_MINUTES } from './checkout-expiry.js';
import { createDb } from './db.js';
import { createRabbitPublisher, OrderServiceEventSchema } from './events.js';
import { createPrismaOrderStore } from './order-store.js';
import { createMenuClient } from './menu-client.js';
import { createOutboxTable } from './outbox.js';
import { createPaymentConsumer } from './payment-consumer.js';

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(4002),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().min(1),
    RABBITMQ_URL: z.string().min(1),
    // Where dish names, prices and availability are checked.
    MENU_SERVICE_URL: z.url().default('http://localhost:4001'),
    // How long customers have to pay, and how long after that their unpaid
    // orders are cancelled. Fractions are fine (the end-to-end test uses
    // a few seconds).
    CHECKOUT_PAY_MINUTES: z.coerce.number().positive().default(DEFAULT_PAY_WITHIN_MINUTES),
    // How far back a stall's board looks for orders.
    BOARD_WINDOW_HOURS: z.coerce.number().positive().default(DEFAULT_BOARD_WINDOW_HOURS),
    CHECKOUT_EXPIRY_GRACE_MINUTES: z.coerce
      .number()
      .nonnegative()
      .default(DEFAULT_EXPIRY_GRACE_MINUTES),
    // How long sent outbox events are kept before the clean-up deletes them.
    OUTBOX_RETENTION_DAYS: z.coerce.number().positive().default(DEFAULT_RETENTION_DAYS),
    // Comma-separated web addresses of the apps, e.g.
    // "https://stallcall.pages.dev,https://stallcall-stalls.pages.dev".
    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((list) =>
        list
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
  })
  .parse(process.env);

const db = createDb(env.DATABASE_URL);
// Connects in the background; until it does, publishes fail and are logged.
const events = createRabbitPublisher(env.RABBITMQ_URL, (err) =>
  app.log.error({ err }, 'RabbitMQ connection error'),
);
const store = createPrismaOrderStore(db);
const app = buildApp(
  {
    store,
    events,
    menu: createMenuClient(env.MENU_SERVICE_URL),
    outbox: { nudge: () => relay.nudge() },
    payWithinMinutes: env.CHECKOUT_PAY_MINUTES,
    boardWindowHours: env.BOARD_WINDOW_HOURS,
    corsOrigins: env.CORS_ORIGINS,
  },
  { logger: true },
);
// Publishes the events saved in the outbox (refund requests), and deletes
// sent ones once they're old.
const outboxTable = createOutboxTable(db);
const relay = createOutboxRelay({
  table: outboxTable,
  schema: OrderServiceEventSchema,
  events,
  log: app.log.child({ component: 'outbox-relay' }),
});
const cleanup = createOutboxCleanup({
  table: outboxTable,
  log: app.log.child({ component: 'outbox-cleanup' }),
  retentionDays: env.OUTBOX_RETENTION_DAYS,
});
// Moves a checkout's orders on when its payment succeeds.
const payments = createPaymentConsumer(env.RABBITMQ_URL, {
  store,
  events,
  outbox: { nudge: () => relay.nudge() },
  log: app.log.child({ component: 'payment-consumer' }),
});

// Cancels checkouts nobody paid for in time.
const expiry = createCheckoutExpiry({
  store,
  events,
  log: app.log.child({ component: 'checkout-expiry' }),
  graceMinutes: env.CHECKOUT_EXPIRY_GRACE_MINUTES,
});

// Stop taking payment events and expiring checkouts first (unfinished
// messages go back to the queue), then finish the outbox round in progress,
// then close the connections.
app.addHook('onClose', async () => {
  await payments.close();
  await expiry.stop();
  await relay.stop();
  await cleanup.stop();
  await events.close();
  await db.$disconnect();
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  expiry.start();
  relay.start();
  cleanup.start();
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
