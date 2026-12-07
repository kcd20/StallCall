import Fastify, { type FastifyServerOptions } from 'fastify';
import { z } from 'zod';
import type { MenuStore } from './menu-store.js';

export const SERVICE_NAME = 'menu-service';

// What the app needs from outside. index.ts passes the real Prisma store;
// tests pass a fake.
export interface AppDeps {
  store: MenuStore;
}

const StallParams = z.object({ id: z.uuid() });

export function buildApp({ store }: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);

  app.get('/health', async () => ({ status: 'ok', service: SERVICE_NAME }));

  app.get('/stalls', async () => ({ stalls: await store.listStalls() }));

  app.get('/stalls/:id', async (request, reply) => {
    // Check the id before it reaches Postgres: the column is a UUID, so a
    // malformed id would make the query throw and return a 500.
    const params = StallParams.safeParse(request.params);
    if (!params.success) {
      return reply
        .code(400)
        .send({ statusCode: 400, error: 'Bad Request', message: 'Stall id must be a UUID' });
    }

    const stall = await store.getStall(params.data.id);
    if (!stall) {
      return reply
        .code(404)
        .send({ statusCode: 404, error: 'Not Found', message: 'Stall not found' });
    }

    return stall;
  });

  return app;
}
