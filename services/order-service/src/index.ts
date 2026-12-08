import { z } from 'zod';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import { createRabbitPublisher } from './events.js';
import { createPrismaOrderStore } from './order-store.js';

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
const app = buildApp({ store: createPrismaOrderStore(db), events }, { logger: true });

// Close the database and RabbitMQ connections when the server shuts down.
app.addHook('onClose', async () => {
  await events.close();
  await db.$disconnect();
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
