import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type FastifyPluginAsyncZod,
} from 'fastify-type-provider-zod';
import { checkTransition } from './order-status.js';
import type { OrderStore } from './order-store.js';
import { calculateTotalCents } from './pricing.js';
import {
  CheckoutParamsSchema,
  CheckoutSchema,
  CreateCheckoutBodySchema,
  CreateOrderBodySchema,
  ErrorSchema,
  HealthSchema,
  OrderListSchema,
  OrderParamsSchema,
  OrderSchema,
  StallOrdersParamsSchema,
  StallOrdersQuerySchema,
  UpdateStatusBodySchema,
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

    app.post(
      '/checkouts',
      {
        schema: {
          tags: ['checkouts'],
          summary: 'Place orders at several stalls at once, paid for together',
          description:
            'Creates one PENDING_PAYMENT order per stall, all linked to one checkout whose ' +
            'total is what the customer pays. Either every order is created or none is.',
          body: CreateCheckoutBodySchema,
          response: { 201: CheckoutSchema, 400: ErrorSchema },
        },
      },
      async (request, reply) => {
        const { customerName } = request.body;
        const orders = request.body.orders.map((order) => ({
          ...order,
          totalCents: calculateTotalCents(order.items),
        }));
        const checkout = await store.createCheckout({
          customerName,
          orders,
          totalCents: orders.reduce((sum, order) => sum + order.totalCents, 0),
        });

        // TODO(week 3): publish OrderStatusChanged for each order, as POST /orders does.
        // TODO(payment): payment-service charges checkout.totalCents once.

        return reply.code(201).send(checkout);
      },
    );

    app.get(
      '/checkouts/:id',
      {
        schema: {
          tags: ['checkouts'],
          summary: 'Get a checkout with each stall’s order and the total',
          params: CheckoutParamsSchema,
          response: { 200: CheckoutSchema, 400: ErrorSchema, 404: ErrorSchema },
        },
      },
      async (request, reply) => {
        const checkout = await store.getCheckout(request.params.id);
        if (!checkout) return reply.code(404).send(notFound('Checkout not found'));
        return checkout;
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

    app.get(
      '/stalls/:stallId/orders',
      {
        schema: {
          tags: ['orders'],
          summary: "A stall's orders, newest first, optionally filtered by status",
          params: StallOrdersParamsSchema,
          querystring: StallOrdersQuerySchema,
          response: { 200: OrderListSchema, 400: ErrorSchema },
        },
      },
      async (request) => ({
        orders: await store.listStallOrders(request.params.stallId, request.query.status),
      }),
    );

    // TODO(auth): only the stall that owns the order should change its status.
    app.patch(
      '/orders/:id/status',
      {
        schema: {
          tags: ['orders'],
          summary: "Move an order to its next status (see the state machine's rules)",
          params: OrderParamsSchema,
          body: UpdateStatusBodySchema,
          response: { 200: OrderSchema, 400: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema },
        },
      },
      async (request, reply) => {
        const order = await store.getOrder(request.params.id);
        if (!order) return reply.code(404).send(notFound('Order not found'));

        // The state machine decides; a refused move is a 409 Conflict: the
        // request is well-formed, but clashes with the order's current state.
        const from = order.status;
        const to = request.body.status;
        const check = checkTransition(from, to);
        if (!check.ok) return reply.code(409).send(conflict(check.message));

        const updated = await store.updateStatus(order.id, from, to);
        if (!updated) {
          // Someone else changed the status between our read and our write.
          return reply
            .code(409)
            .send(conflict('Order status changed while updating; fetch it and try again'));
        }

        // TODO(week 3): publish OrderStatusChanged (previousStatus: from,
        // newStatus: to) to RabbitMQ here.

        return updated;
      },
    );
  };
}

function notFound(message: string) {
  return { statusCode: 404, error: 'Not Found', message };
}

function conflict(message: string) {
  return { statusCode: 409, error: 'Conflict', message };
}
