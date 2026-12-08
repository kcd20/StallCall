import { z } from 'zod';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import { createRabbitPublisher } from './events.js';
import { createPrismaOrderStore } from './order-store.js';
import { createPaymentConsumer } from './payment-consumer.js';

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(4002),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().min(1),
    RABBITMQ_URL: z.string().min(1),
  })
  .parse(process.env);

const db = createDb(env.DATABASE_URL);
// Connects in the background; until it does, publishes fail and are logged.
const events = createRabbitPublisher(env.RABBITMQ_URL, (err) =>
  app.log.error({ err }, 'RabbitMQ connection error'),
);
const store = createPrismaOrderStore(db);
const app = buildApp({ store, events }, { logger: true });
// Moves a checkout's orders on when its payment succeeds.
const payments = createPaymentConsumer(env.RABBITMQ_URL, {
  store,
  events,
  log: app.log.child({ component: 'payment-consumer' }),
});

// Stop taking payment events first (unfinished ones go back to the queue),
// then close the connections.
app.addHook('onClose', async () => {
  await payments.close();
  await events.close();
  await db.$disconnect();
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
