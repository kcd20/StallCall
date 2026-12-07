import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type FastifyPluginAsyncZod,
} from 'fastify-type-provider-zod';
import type { MenuStore } from './menu-store.js';
import {
  ErrorSchema,
  HealthSchema,
  StallDetailSchema,
  StallListSchema,
  StallParamsSchema,
} from './schemas.js';

export const SERVICE_NAME = 'menu-service';

// What the app needs from outside. index.ts passes the real Prisma store;
// tests pass a fake.
export interface AppDeps {
  store: MenuStore;
}

export function buildApp({ store }: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);

  // Let Fastify validate requests and responses with Zod schemas.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Build an OpenAPI description from the route schemas, served at /docs.
  app.register(swagger, {
    openapi: {
      info: { title: 'StallCall menu-service', version: '0.1.0' },
    },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, { routePrefix: '/docs' });

  // Registered after swagger, so swagger sees every route below.
  app.register(routes(store));

  return app;
}

function routes(store: MenuStore): FastifyPluginAsyncZod {
  return async (app) => {
    app.get(
      '/health',
      { schema: { tags: ['health'], response: { 200: HealthSchema } } },
      async () => ({ status: 'ok' as const, service: SERVICE_NAME }),
    );

    app.get(
      '/stalls',
      {
        schema: {
          tags: ['stalls'],
          summary: 'List all stalls',
          response: { 200: StallListSchema },
        },
      },
      async () => ({ stalls: await store.listStalls() }),
    );

    app.get(
      '/stalls/:id',
      {
        schema: {
          tags: ['stalls'],
          summary: 'Get one stall with its dishes',
          // A non-UUID id is rejected with a 400 before the handler runs.
          params: StallParamsSchema,
          response: { 200: StallDetailSchema, 400: ErrorSchema, 404: ErrorSchema },
        },
      },
      async (request, reply) => {
        // request.params.id is typed as string, and already checked.
        const stall = await store.getStall(request.params.id);
        if (!stall) {
          return reply
            .code(404)
            .send({ statusCode: 404, error: 'Not Found', message: 'Stall not found' });
        }
        return stall;
      },
    );
  };
}
