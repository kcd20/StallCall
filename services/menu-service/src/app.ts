import Fastify, { type FastifyServerOptions } from 'fastify';
import type { MenuStore } from './menu-store.js';

export const SERVICE_NAME = 'menu-service';

// What the app needs from outside. index.ts passes the real Prisma store;
// tests pass a fake.
export interface AppDeps {
  store: MenuStore;
}

export function buildApp({ store }: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);

  app.get('/health', async () => ({ status: 'ok', service: SERVICE_NAME }));

  app.get('/stalls', async () => ({ stalls: await store.listStalls() }));

  return app;
}
