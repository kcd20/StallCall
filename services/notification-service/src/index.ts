import { z } from 'zod';
import { buildApp } from './app.js';
import { createEventConsumer } from './consumer.js';
import { createLiveUpdates } from './live-updates.js';

const env = z
  .object({
    PORT: z.coerce.number().int().positive().default(4004),
    HOST: z.string().default('0.0.0.0'),
    RABBITMQ_URL: z.string().min(1),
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

const liveUpdates = createLiveUpdates();
const app = buildApp({ liveUpdates, corsOrigins: env.CORS_ORIGINS }, { logger: true });

// Every OrderStatusChanged event from RabbitMQ goes to the watching browsers.
const consumer = createEventConsumer(env.RABBITMQ_URL, liveUpdates.publish, app.log);

app.addHook('onClose', async () => {
  await consumer.close();
});

try {
  await app.listen({ port: env.PORT, host: env.HOST });
} catch (err) {
  app.log.error(err);
  process.exit(1);
}
