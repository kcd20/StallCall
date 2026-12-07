import { z } from 'zod';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import { createPrismaMenuStore } from './menu-store.js';

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(4001),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().min(1),
  })
  .parse(process.env);

const db = createDb(env.DATABASE_URL);
const app = buildApp({ store: createPrismaMenuStore(db) }, { logger: true });

// Close the database connections when the server shuts down.
app.addHook('onClose', async () => {
  await db.$disconnect();
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
