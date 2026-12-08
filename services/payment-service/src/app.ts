import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyServerOptions } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type FastifyPluginAsyncZod,
} from 'fastify-type-provider-zod';
import { OrderServiceError, type OrderClient } from './order-client.js';
import type { PaymentStore } from './payment-store.js';
import type { PaymentProvider } from './providers/index.js';
import {
  CreatePaymentBodySchema,
  ErrorSchema,
  HealthSchema,
  MOCK_DECLINE_REASON,
  MockResultBodySchema,
  PaymentParamsSchema,
  PaymentSchema,
} from './schemas.js';

export const SERVICE_NAME = 'payment-service';

// What the app needs from outside. index.ts passes the real ones; tests pass fakes.
export interface AppDeps {
  store: PaymentStore;
  orders: OrderClient;
  provider: PaymentProvider;
  // The outbox relay: told when an event has just been saved, so it sends it
  // now rather than on its next round.
  outbox: { nudge(): void };
}

export function buildApp(deps: AppDeps, opts: FastifyServerOptions = {}) {
  const app = Fastify(opts);

  // Let Fastify validate requests and responses with Zod schemas.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Build an OpenAPI description from the route schemas, served at /docs.
  app.register(swagger, {
    openapi: { info: { title: 'StallCall payment-service', version: '0.1.0' } },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, { routePrefix: '/docs' });

  // order-service is down or misbehaving: the customer can retry shortly.
  app.setErrorHandler((err, request, reply) => {
    if (err instanceof OrderServiceError) {
      request.log.error({ err }, 'order-service request failed');
      return reply.code(503).send({
        statusCode: 503,
        error: 'Service Unavailable',
        message: 'Couldn’t check the order right now; try again shortly',
      });
    }
    return reply.send(err);
  });

  // Registered after swagger, so swagger sees every route below.
  app.register(routes(deps));

  return app;
}

function routes({ store, orders, provider, outbox }: AppDeps): FastifyPluginAsyncZod {
  return async (app) => {
    app.get(
      '/health',
      { schema: { tags: ['health'], response: { 200: HealthSchema } } },
      async () => ({ status: 'ok' as const, service: SERVICE_NAME }),
    );

    app.post(
      '/payments',
      {
        schema: {
          tags: ['payments'],
          summary: 'Start paying for a checkout',
          description:
            'Creates a payment for the checkout’s total, as order-service reports it. If the ' +
            'checkout already has a pending payment, returns that one (200) instead of a second.',
          body: CreatePaymentBodySchema,
          response: {
            200: PaymentSchema,
            201: PaymentSchema,
            400: ErrorSchema,
            404: ErrorSchema,
            409: ErrorSchema,
            503: ErrorSchema,
          },
        },
      },
      async (request, reply) => {
        const { checkoutId } = request.body;
        const checkout = await orders.getCheckout(checkoutId);
        if (!checkout) return reply.code(404).send(notFound('Checkout not found'));

        const active = await store.findActive(checkoutId);
        if (active?.status === 'SUCCEEDED') {
          return reply.code(409).send(conflict('This checkout is already paid'));
        }
        // A double tap or a second tab: carry on with the same payment.
        if (active) return reply.code(200).send(active);

        // e.g. a stall cancelled one of the orders: the total no longer holds.
        if (!checkout.orders.every((order) => order.status === 'PENDING_PAYMENT')) {
          return reply.code(409).send(conflict('These orders can no longer be paid for'));
        }

        const started = await provider.createPayment({
          checkoutId,
          amountCents: checkout.totalCents,
          currency: 'SGD',
        });
        const created = await store.create({
          checkoutId,
          provider: provider.name,
          providerPaymentId: started.paymentId,
          amountCents: checkout.totalCents,
        });
        if (created) return reply.code(201).send(created);

        // Another request created one between our check and our insert; use
        // theirs. (The provider payment we just started is never used.)
        const winner = await store.findActive(checkoutId);
        if (!winner) throw new Error('Payment vanished after a conflicting insert');
        return reply.code(200).send(winner);
      },
    );

    app.get(
      '/payments/:id',
      {
        schema: {
          tags: ['payments'],
          summary: 'Get a payment and its status',
          params: PaymentParamsSchema,
          response: { 200: PaymentSchema, 400: ErrorSchema, 404: ErrorSchema },
        },
      },
      async (request, reply) => {
        const payment = await store.get(request.params.id);
        if (!payment) return reply.code(404).send(notFound('Payment not found'));
        return payment;
      },
    );

    // Only with the mock provider: stands in for the card form and the
    // provider's "payment finished" callback (a Stripe webhook, later). No real
    // money moves either way.
    if (provider.name === 'mock') {
      app.post(
        '/payments/:id/mock-result',
        {
          schema: {
            tags: ['payments'],
            summary: 'Mock provider only: finish a pending payment as paid or declined',
            params: PaymentParamsSchema,
            body: MockResultBodySchema,
            response: { 200: PaymentSchema, 400: ErrorSchema, 404: ErrorSchema, 409: ErrorSchema },
          },
        },
        async (request, reply) => {
          const { id } = request.params;
          const result =
            request.body.outcome === 'pay'
              ? ({ status: 'SUCCEEDED' } as const)
              : ({ status: 'FAILED', reason: MOCK_DECLINE_REASON } as const);

          const finished = await store.complete(id, result);
          if (finished) {
            outbox.nudge();
            return finished;
          }

          const payment = await store.get(id);
          if (!payment) return reply.code(404).send(notFound('Payment not found'));
          return reply
            .code(409)
            .send(
              conflict(
                `This payment has already ${payment.status === 'SUCCEEDED' ? 'succeeded' : 'failed'}`,
              ),
            );
        },
      );
    }
  };
}

function notFound(message: string) {
  return { statusCode: 404, error: 'Not Found', message };
}

function conflict(message: string) {
  return { statusCode: 409, error: 'Conflict', message };
}
