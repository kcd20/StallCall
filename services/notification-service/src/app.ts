import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify, {
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import { z } from 'zod';
import { SECURITY_HEADERS } from '@stallcall/shared/security-headers';
import {
  createLiveUpdates,
  type LiveUpdates,
  type OrderChange,
  type Topic,
} from './live-updates.js';

export const SERVICE_NAME = 'notification-service';

// Browsers wait this long before reconnecting after a dropped stream.
export const RETRY_MS = 3000;
// A comment line sent this often, so proxies don't close a quiet stream.
export const KEEPALIVE_MS = 25_000;

const IdParamsSchema = z.object({ id: z.uuid() });

// What the app needs from outside. index.ts feeds RabbitMQ events into
// `liveUpdates`; tests publish to it directly.
export interface AppDeps {
  liveUpdates?: LiveUpdates;
  // Web addresses of the apps allowed to call from a browser (CORS_ORIGINS).
  corsOrigins?: string[];
}

export function buildApp(
  { liveUpdates = createLiveUpdates(), corsOrigins }: AppDeps = {},
  opts: FastifyServerOptions = {},
) {
  const app = Fastify(opts);
  // Security headers on every response (see @stallcall/shared/security-headers).
  app.register(helmet, SECURITY_HEADERS);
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

  // Open streams, so shutdown can end them (otherwise the server would wait
  // for browsers to hang up).
  const openStreams = new Set<() => void>();
  app.addHook('preClose', async () => {
    for (const end of openStreams) end();
  });

  app.get('/health', async () => ({ status: 'ok', service: SERVICE_NAME }));
  // The same check for the apps' wake-up banner. Browsers can't use /health:
  // EasyPrivacy (uBlock Origin and other blockers) blocks every
  // onrender.com/health request. Render's own checks still use /health.
  app.get('/wake', async () => ({ status: 'ok', service: SERVICE_NAME }));

  // Server-Sent Events: the response stays open and the server writes an
  // `order-changed` message whenever a watched order changes. Browsers read it
  // with `new EventSource(url)`, which also reconnects by itself.
  // TODO(auth): check the caller may watch this stall, checkout or order.
  function stream(topicFor: (id: string) => Topic) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      const params = IdParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply
          .code(400)
          .send({ statusCode: 400, error: 'Bad Request', message: 'id must be a UUID' });
      }

      // From here on we write to the raw Node response ourselves.
      reply.hijack();
      const res = reply.raw;
      // Headers already set on the reply, such as CORS's: writing to the raw
      // response would otherwise leave them out.
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) res.setHeader(name, value);
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache',
        connection: 'keep-alive',
        // Stop proxies such as nginx from holding messages back.
        'x-accel-buffering': 'no',
      });
      res.write(`retry: ${RETRY_MS}\n\n`);

      const send = (change: OrderChange) => {
        res.write(`event: order-changed\ndata: ${JSON.stringify(change)}\n\n`);
      };
      const unsubscribe = liveUpdates.subscribe(topicFor(params.data.id), send);
      const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), KEEPALIVE_MS);

      // Runs once, whether the browser hung up or the server is shutting down.
      let ended = false;
      const end = () => {
        if (ended) return;
        ended = true;
        clearInterval(keepAlive);
        unsubscribe();
        openStreams.delete(end);
        res.end();
      };
      openStreams.add(end);
      // The browser went away (tab closed, network lost, page changed). The
      // response's "close" is the reliable signal; the request's can fire as
      // soon as the request has been read.
      res.on('close', end);
    };
  }

  app.get(
    '/streams/stalls/:id',
    stream((id) => `stall:${id}`),
  );
  app.get(
    '/streams/checkouts/:id',
    stream((id) => `checkout:${id}`),
  );
  app.get(
    '/streams/orders/:id',
    stream((id) => `order:${id}`),
  );

  return app;
}
