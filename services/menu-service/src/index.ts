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
    // Needed to change stalls and dishes; without it, editing is turned off.
    ADMIN_API_KEY: z
      .string()
      .default('')
      .refine((key) => key === '' || key.length >= 16, {
        message: 'ADMIN_API_KEY must be at least 16 characters',
      }),
  })
  .parse(process.env);

const db = createDb(env.DATABASE_URL);
const app = buildApp(
  {
    store: createPrismaMenuStore(db),
    corsOrigins: env.CORS_ORIGINS,
    ...(env.ADMIN_API_KEY ? { adminApiKey: env.ADMIN_API_KEY } : {}),
  },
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
