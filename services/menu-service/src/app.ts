import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, {
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import { createHash, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type FastifyPluginAsyncZod,
} from 'fastify-type-provider-zod';
import type { MenuStore } from './menu-store.js';
import {
  CreateDishBodySchema,
  DishParamsSchema,
  DishSchema,
  ErrorSchema,
  HealthSchema,
  StallDetailSchema,
  StallListSchema,
  StallParamsSchema,
  StallSummarySchema,
  UpdateDishBodySchema,
  UpdateStallBodySchema,
} from './schemas.js';

export const SERVICE_NAME = 'menu-service';

// Dish pictures, served at /images/... (e.g. /images/dishes/laksa.svg).
// One level up from this file: works from src/ (dev) and dist/ (built).
const PUBLIC_DIR = path.join(import.meta.dirname, '..', 'public');

// What the app needs from outside. index.ts passes the real Prisma store;
// tests pass a fake.
export interface AppDeps {
  store: MenuStore;
  // Web addresses of the apps allowed to call from a browser (CORS_ORIGINS).
  corsOrigins?: string[];
  // Required to change stalls and dishes (ADMIN_API_KEY). Unset: editing is off.
  adminApiKey?: string;
}

export function buildApp(
  { store, corsOrigins, adminApiKey }: AppDeps,
  opts: FastifyServerOptions = {},
) {
  const app = Fastify(opts);
  // In production the apps are served from other web addresses than the
  // services, so browsers must be told those origins may call (CORS). Unset in
  // dev, where Vite's proxy makes everything one origin.
  if (corsOrigins?.length)
    app.register(cors, {
      origin: corsOrigins,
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
      info: { title: 'StallCall menu-service', version: '0.1.0' },
      components: {
        securitySchemes: {
          adminKey: {
            type: 'http',
            scheme: 'bearer',
            description: 'The admin key (ADMIN_API_KEY), needed to change stalls and dishes.',
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });
  app.register(swaggerUi, { routePrefix: '/docs' });

  // Pictures change rarely, so browsers may keep them for a day.
  app.register(fastifyStatic, { root: PUBLIC_DIR, prefix: '/images/', maxAge: '1d' });

  // Registered after swagger, so swagger sees every route below.
  app.register(routes(store, requireAdminKey(adminApiKey)));

  return app;
}

// Runs before each route that changes the menu. The apps only read it, so
// changing stalls and dishes needs the admin key; without one configured,
// editing is turned off rather than open to anyone.
function requireAdminKey(adminApiKey: string | undefined) {
  // Compared as fixed-length hashes, in constant time, so neither the time a
  // check takes nor its length gives the key away.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const expected = adminApiKey ? digest(adminApiKey) : null;

  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!expected) {
      return reply.code(403).send({
        statusCode: 403,
        error: 'Forbidden',
        message: 'Menu editing is turned off on this server',
      });
    }
    const [scheme, key] = (request.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !key || !timingSafeEqual(digest(key), expected)) {
      return reply.code(401).header('www-authenticate', 'Bearer').send({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Changing the menu needs the admin key',
      });
    }
  };
}

type AdminCheck = ReturnType<typeof requireAdminKey>;

function routes(store: MenuStore, requireAdmin: AdminCheck): FastifyPluginAsyncZod {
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
        if (!stall) return reply.code(404).send(notFound('Stall not found'));
        return stall;
      },
    );

    // Changing the menu: admin key only (see requireAdminKey).

    app.patch(
      '/stalls/:id',
      {
        schema: {
          tags: ['stalls'],
          summary: 'Open or close a stall, or change its average prep time',
          security: [{ adminKey: [] }],
          params: StallParamsSchema,
          body: UpdateStallBodySchema,
          response: {
            200: StallSummarySchema,
            400: ErrorSchema,
            401: ErrorSchema,
            403: ErrorSchema,
            404: ErrorSchema,
          },
        },
        onRequest: requireAdmin,
      },
      async (request, reply) => {
        const stall = await store.updateStall(request.params.id, request.body);
        if (!stall) return reply.code(404).send(notFound('Stall not found'));
        return stall;
      },
    );

    app.post(
      '/stalls/:id/dishes',
      {
        schema: {
          tags: ['dishes'],
          summary: "Add a dish to a stall's menu",
          security: [{ adminKey: [] }],
          params: StallParamsSchema,
          body: CreateDishBodySchema,
          response: {
            201: DishSchema,
            400: ErrorSchema,
            401: ErrorSchema,
            403: ErrorSchema,
            404: ErrorSchema,
          },
        },
        onRequest: requireAdmin,
      },
      async (request, reply) => {
        const dish = await store.createDish(request.params.id, request.body);
        if (!dish) return reply.code(404).send(notFound('Stall not found'));
        // 201 Created: a new resource now exists.
        return reply.code(201).send(dish);
      },
    );

    app.patch(
      '/dishes/:id',
      {
        schema: {
          tags: ['dishes'],
          summary: "Change a dish's price or availability",
          security: [{ adminKey: [] }],
          params: DishParamsSchema,
          body: UpdateDishBodySchema,
          response: {
            200: DishSchema,
            400: ErrorSchema,
            401: ErrorSchema,
            403: ErrorSchema,
            404: ErrorSchema,
          },
        },
        onRequest: requireAdmin,
      },
      async (request, reply) => {
        const dish = await store.updateDish(request.params.id, request.body);
        if (!dish) return reply.code(404).send(notFound('Dish not found'));
        return dish;
      },
    );
  };
}

function notFound(message: string) {
  return { statusCode: 404, error: 'Not Found', message };
}
