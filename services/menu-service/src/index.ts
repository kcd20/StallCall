import { z } from 'zod';
import { buildApp } from './app.js';
import { createDb } from './db.js';
import { createPrismaMenuStore } from './menu-store.js';

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(4001),
    HOST: z.string().default('0.0.0.0'),
    DATABASE_URL: z.string().min(1),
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
const app = buildApp(
  { store: createPrismaMenuStore(db), corsOrigins: env.CORS_ORIGINS },
  { logger: true },
);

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
