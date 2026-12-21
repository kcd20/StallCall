import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyBaseLogger, type FastifyServerOptions } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type FastifyPluginAsyncZod,
} from 'fastify-type-provider-zod';
import type { OrderStatusChanged } from '@stallcall/shared';
import { SECURITY_HEADERS } from '@stallcall/shared/security-headers';
import { announce as announceEvents, orderStatusChanged, type EventPublisher } from './events.js';
import { priceOrders } from './menu-check.js';
import { MenuServiceError, type MenuClient } from './menu-client.js';
import { BOARD_STATUSES, checkTransition } from './order-status.js';
import type { OrderStore } from './order-store.js';
import {
  CheckoutParamsSchema,
  CheckoutSchema,
  CreateCheckoutBodySchema,
  ErrorSchema,
  HealthSchema,
  OrderListSchema,
  OrderParamsSchema,
  OrderQueueSchema,
  OrderSchema,
  QueueListSchema,
  StallOrdersParamsSchema,
  StallOrdersQuerySchema,
  UpdateStatusBodySchema,
} from './schemas.js';

export const SERVICE_NAME = 'order-service';

// What the app needs from outside. index.ts passes the real Prisma store and
// RabbitMQ publisher; tests pass fakes.
export interface AppDeps {
  // Web addresses of the apps allowed to call from a browser (CORS_ORIGINS).
  corsOrigins?: string[];
  store: OrderStore;
  events: EventPublisher;
  // Where dish names, prices and availability come from.
  menu: MenuClient;
  // The outbox relay: told when a refund request was just saved (a paid order
  // cancelled), so it goes out now rather than on the relay's next round.
  outbox?: { nudge(): void };
  // How long a customer has to pay for a checkout (default 15 minutes).
  payWithinMinutes?: number;
  // How far back a stall's board looks (default 3 hours). Older unfinished
  // orders were long since collected or abandoned, so they leave the board.
  boardWindowHours?: number;
}

export const DEFAULT_PAY_WITHIN_MINUTES = 15;
export const DEFAULT_BOARD_WINDOW_HOURS = 3;

export function buildApp(deps: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);
  // Security headers on every response (see @stallcall/shared/security-headers).
  app.register(helmet, SECURITY_HEADERS);
  // In production the apps are served from other web addresses than the
  // services, so browsers must be told those origins may call (CORS). Unset in
  // dev, where Vite's proxy makes everything one origin.
  if (deps.corsOrigins?.length)
    app.register(cors, {
      origin: deps.corsOrigins,
      // The plugin allows only GET, HEAD and POST by default; the stall
      // dashboard also PATCHes order statuses.
      methods: ['GET', 'HEAD', 'POST', 'PATCH'],
    });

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

  // menu-service is down or misbehaving: the customer can retry shortly.
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof MenuServiceError) {
      request.log.error({ err }, 'menu-service request failed');
      return reply.code(503).send({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Couldn’t check the menu right now; try again shortly',
      });
    }
    return reply.send(err);
  });

  // Registered after swagger, so swagger sees every route below.
  app.register(routes(deps));

  return app;
}

function routes({
  store,
  events,
  menu,
  outbox,
  payWithinMinutes = DEFAULT_PAY_WITHIN_MINUTES,
  boardWindowHours = DEFAULT_BOARD_WINDOW_HOURS,
}: AppDeps): FastifyPluginAsyncZod {
  const announce = (log: FastifyBaseLogger, changes: OrderStatusChanged[]) =>
    announceEvents(events, log, changes);
  // How far back boards and queues look: older unfinished orders were long
  // since collected or abandoned.
  const boardWindowStart = () => new Date(Date.now() - boardWindowHours * 60 * 60_000);

  return async (app) => {
    app.get(
      '/health',
      { schema: { tags: ['health'], response: { 200: HealthSchema } } },
      async () => ({ status: 'ok' as const, service: SERVICE_NAME }),
    );

    // The same check for the apps' wake-up banner. Browsers can't use /health:
    // EasyPrivacy (uBlock Origin and other blockers) blocks every
    // onrender.com/health request. Render's own checks still use /health.
    app.get(
      '/wake',
      { schema: { tags: ['health'], response: { 200: HealthSchema } } },
      async () => ({ status: 'ok' as const, service: SERVICE_NAME }),
    );

    app.post(
      '/checkouts',
      {
        schema: {
          tags: ['checkouts'],
          summary: 'Place orders at several stalls at once, paid for together',
          description:
            'Creates one PENDING_PAYMENT order per stall, all linked to one checkout whose ' +
            'total is what the customer pays. Either every order is created or none is. ' +
            'Dish names and prices come from menu-service; a closed stall or an unavailable ' +
            'dish is refused (409). Unpaid by expiresAt, the orders are cancelled shortly after.',
          body: CreateCheckoutBodySchema,
          response: { 201: CheckoutSchema, 400: ErrorSchema, 409: ErrorSchema, 503: ErrorSchema },
        },
      },
      async (request, reply) => {
        const { customerName } = request.body;
        // Each stall as menu-service has it now (all at once), then the prices.
        const stallIds = request.body.orders.map((order) => order.stallId);
        const stalls = new Map(
          await Promise.all(stallIds.map(async (id) => [id, await menu.getStall(id)] as const)),
        );
        const priced = priceOrders(request.body.orders, stalls);
        if (!priced.ok) return reply.code(409).send(conflict(priced.message));

        const { orders } = priced;
        const checkout = await store.createCheckout({
          customerName,
          orders,
          totalCents: orders.reduce((sum, order) => sum + order.totalCents, 0),
          expiresAt: new Date(Date.now() + payWithinMinutes * 60_000),
        });

        announce(
          request.log,
          checkout.orders.map((order) => orderStatusChanged(order, null)),
        );
        // The customer now pays checkout.totalCents once, through
        // payment-service; its PaymentSucceeded event moves these orders on
        // (see payment-consumer.ts).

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
          summary: "A stall's board: its active orders, newest first",
          description:
            "What a stall's board shows: orders that are paid and not yet collected (RECEIVED, " +
            'PREPARING, READY), placed in the last few hours (BOARD_WINDOW_HOURS, default 3). ' +
            'Pass status for orders with that one status instead, such as COLLECTED. Older ' +
            'orders still exist and can be fetched one by one.',
          params: StallOrdersParamsSchema,
          querystring: StallOrdersQuerySchema,
          response: { 200: OrderListSchema, 400: ErrorSchema },
        },
      },
      async (request) => ({
        orders: await store.listStallOrders(
          request.params.stallId,
          request.query.status ? [request.query.status] : BOARD_STATUSES,
          boardWindowStart(),
        ),
      }),
    );

    // Public, like the menu: customers see how busy each stall is.
    app.get(
      '/queues',
      {
        schema: {
          tags: ['queues'],
          summary: 'How many orders each stall has waiting (received or being prepared)',
          description:
            'Stalls with none are left out. Only orders from the last few hours ' +
            '(BOARD_WINDOW_HOURS) count, as on the boards. The wait customers are shown is ' +
            'estimatedWaitMinutes in @stallcall/shared/wait.',
          response: { 200: QueueListSchema },
        },
      },
      async () => ({ queues: await store.queueSizes(boardWindowStart()) }),
    );

    app.get(
      '/orders/:id/queue',
      {
        schema: {
          tags: ['queues'],
          summary: "How many of the stall's waiting orders are ahead of this one",
          params: OrderParamsSchema,
          response: { 200: OrderQueueSchema, 400: ErrorSchema, 404: ErrorSchema },
        },
      },
      async (request, reply) => {
        const ordersAhead = await store.ordersAhead(request.params.id, boardWindowStart());
        if (ordersAhead === null) return reply.code(404).send(notFound('Order not found'));
        return { ordersAhead };
      },
    );

    // TODO(auth): only the stall that owns the order should change its status.
    app.patch(
      '/orders/:id/status',
      {
        schema: {
          tags: ['orders'],
          summary: "Move an order to its next status (see the state machine's rules)",
          description:
            'For the stalls (and cancelling). PENDING_PAYMENT → RECEIVED is refused: ' +
            'order-service makes that move itself when the checkout is paid.',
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
        // Only a successful payment sends an order to the stall (see
        // payment-consumer.ts); nobody can accept an unpaid order by hand.
        if (from === 'PENDING_PAYMENT' && to === 'RECEIVED') {
          return reply
            .code(409)
            .send(conflict('This order is not paid yet; it is received once it is paid for'));
        }
        const check = checkTransition(from, to);
        if (!check.ok) return reply.code(409).send(conflict(check.message));

        const updated = await store.updateStatus(order.id, from, to);
        if (!updated) {
          // Someone else changed the status between our read and our write.
          return reply
            .code(409)
            .send(conflict('Order status changed while updating; fetch it and try again'));
        }

        // Cancelling a paid order saved a refund request in the outbox.
        if (to === 'CANCELLED') outbox?.nudge();
        announce(request.log, [orderStatusChanged(updated, from)]);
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
