import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type FastifyPluginAsyncZod,
} from 'fastify-type-provider-zod';
import type { OrderStore } from './order-store.js';
import { calculateTotalCents } from './pricing.js';
import {
  CreateOrderBodySchema,
  ErrorSchema,
  HealthSchema,
  OrderParamsSchema,
  OrderSchema,
} from './schemas.js';

export const SERVICE_NAME = 'order-service';

// What the app needs from outside. index.ts passes the real Prisma store;
// tests pass a fake.
export interface AppDeps {
  store: OrderStore;
}

export function buildApp({ store }: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);

  // Let Fastify validate requests and responses with Zod schemas.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Build an OpenAPI description from the route schemas, served at /docs.
  app.register(swagger, {
    openapi: {
      info: { title: 'StallCall order-service', version: '0.1.0' },
    },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, { routePrefix: '/docs' });

  // Registered after swagger, so swagger sees every route below.
  app.register(routes(store));

  return app;
}

function routes(store: OrderStore): FastifyPluginAsyncZod {
  return async (app) => {
    app.get(
      '/health',
      { schema: { tags: ['health'], response: { 200: HealthSchema } } },
      async () => ({ status: 'ok' as const, service: SERVICE_NAME }),
    );

    app.post(
      '/orders',
      {
        schema: {
          tags: ['orders'],
          summary: 'Place an order; it starts as PENDING_PAYMENT',
          body: CreateOrderBodySchema,
          response: { 201: OrderSchema, 400: ErrorSchema },
        },
      },
      async (request, reply) => {
        const order = await store.createOrder({
          ...request.body,
          totalCents: calculateTotalCents(request.body.items),
        });

        // TODO(week 3): publish OrderStatusChanged (previousStatus: null,
        // newStatus: PENDING_PAYMENT) to RabbitMQ here.

        return reply.code(201).send(order);
      },
    );

    app.get(
      '/orders/:id',
      {
        schema: {
          tags: ['orders'],
          summary: 'Get one order with its items',
          params: OrderParamsSchema,
          response: { 200: OrderSchema, 400: ErrorSchema, 404: ErrorSchema },
        },
      },
      async (request, reply) => {
        const order = await store.getOrder(request.params.id);
        if (!order) return reply.code(404).send(notFound('Order not found'));
        return order;
      },
    );
  };
}

function notFound(message: string) {
  return { statusCode: 404, error: 'Not Found', message };
}
