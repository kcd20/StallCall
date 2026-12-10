import { z } from 'zod';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import {
  createOutboxCleanup,
  createOutboxRelay,
  DEFAULT_RETENTION_DAYS,
} from '@stallcall/shared/outbox';
import { createRabbitPublisher, PaymentServiceEventSchema } from './events.js';
import { createOrderClient } from './order-client.js';
import { createOutboxTable } from './outbox.js';
import { createPrismaPaymentStore } from './payment-store.js';
import { getPaymentProvider } from './providers/index.js';
import { createRefundConsumer } from './refund-consumer.js';
import { createPrismaRefundStore } from './refund-store.js';

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(4003),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().min(1),
    ORDER_SERVICE_URL: z.url().default('http://localhost:4002'),
    RABBITMQ_URL: z.string().min(1),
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
const provider = getPaymentProvider();
// Connects in the background; until it does, the relay's sends fail and the
// events wait in the outbox.
const events = createRabbitPublisher(env.RABBITMQ_URL, (err) =>
  app.log.error({ err }, 'RabbitMQ connection error'),
);
const app = buildApp(
  {
    store: createPrismaPaymentStore(db),
    orders: createOrderClient(env.ORDER_SERVICE_URL),
    provider,
    outbox: { nudge: () => relay.nudge() },
    corsOrigins: env.CORS_ORIGINS,
  },
  { logger: true },
);
const outboxTable = createOutboxTable(db);
const relay = createOutboxRelay({
  table: outboxTable,
  schema: PaymentServiceEventSchema,
  events,
  log: app.log.child({ component: 'outbox-relay' }),
});
// Refunds cancelled orders when order-service asks.
const refunds = createRefundConsumer(env.RABBITMQ_URL, {
  refunds: createPrismaRefundStore(db),
  provider,
  outbox: { nudge: () => relay.nudge() },
  log: app.log.child({ component: 'refund-consumer' }),
});
// Deletes sent events once they're old, so the outbox doesn't grow forever.
const cleanup = createOutboxCleanup({
  table: outboxTable,
  log: app.log.child({ component: 'outbox-cleanup' }),
  retentionDays: env.OUTBOX_RETENTION_DAYS,
});

// On shutdown: stop taking refund requests (an unfinished one goes back to
// the queue), finish the outbox round in progress, then close the connections.
app.addHook('onClose', async () => {
  await refunds.close();
  await relay.stop();
  await cleanup.stop();
  await events.close();
  await db.$disconnect();
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info({ provider: provider.name }, 'payment provider selected');
  relay.start();
  cleanup.start();
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
