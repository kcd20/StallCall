import { z } from 'zod';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import { createRabbitPublisher } from './events.js';
import { createOrderClient } from './order-client.js';
import { createOutboxRelay } from './outbox-relay.js';
import { createPrismaPaymentStore } from './payment-store.js';
import { getPaymentProvider } from './providers/index.js';

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(4003),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().min(1),
    ORDER_SERVICE_URL: z.url().default('http://localhost:4002'),
    RABBITMQ_URL: z.string().min(1),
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
  },
  { logger: true },
);
const relay = createOutboxRelay({ db, events, log: app.log.child({ component: 'outbox-relay' }) });

// On shutdown: finish the round in progress, then close the connections.
app.addHook('onClose', async () => {
  await relay.stop();
  await events.close();
  await db.$disconnect();
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info({ provider: provider.name }, 'payment provider selected');
  relay.start();
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
