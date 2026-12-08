import { z } from 'zod';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import { createOrderClient } from './order-client.js';
import { createPrismaPaymentStore } from './payment-store.js';
import { getPaymentProvider } from './providers/index.js';

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(4003),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().min(1),
    ORDER_SERVICE_URL: z.url().default('http://localhost:4002'),
  })
  .parse(process.env);

const db = createDb(env.DATABASE_URL);
const provider = getPaymentProvider();
const app = buildApp(
  {
    store: createPrismaPaymentStore(db),
    orders: createOrderClient(env.ORDER_SERVICE_URL),
    provider,
  },
  { logger: true },
);

// Close the database connections when the server shuts down.
app.addHook('onClose', async () => {
  await db.$disconnect();
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info({ provider: provider.name }, 'payment provider selected');
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
