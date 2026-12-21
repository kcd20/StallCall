import type { OrderStatusChanged } from '@stallcall/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, RETRY_MS } from './app.js';
import { createLiveUpdates } from './live-updates.js';

const STALL = '11111111-1111-4111-8111-111111111111';
const ORDER = '22222222-2222-4222-8222-222222222222';
const CHECKOUT = '33333333-3333-4333-8333-333333333333';

function event(newStatus: OrderStatusChanged['newStatus']): OrderStatusChanged {
  return {
    type: 'OrderStatusChanged',
    eventId: crypto.randomUUID(),
    occurredAt: '2026-12-08T05:00:00.000Z',
    orderId: ORDER,
    stallId: STALL,
    checkoutId: CHECKOUT,
    previousStatus: null,
    newStatus,
  };
}

describe('GET /health', () => {
  const app = buildApp();

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'notification-service' });
    await app.close();
  });
});

describe('security headers', () => {
  it('are sent with every response', async () => {
    const app = buildApp();
    const res = await app.inject({ method: 'GET', url: '/health' });

    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers['strict-transport-security']).toBeDefined();
    // JSON, not HTML pages: no CSP (see @stallcall/shared/security-headers).
    expect(res.headers['content-security-policy']).toBeUndefined();
    await app.close();
  });
});

describe("GET /wake (the apps' wake-up check)", () => {
  const app = buildApp();

  it('returns ok with the service name', async () => {
    const res = await app.inject({ method: 'GET', url: '/wake' });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', service: 'notification-service' });
    await app.close();
  });
});

// Streams never finish, so these tests run a real server on a free port and
// read the response bit by bit, as a browser's EventSource would.
describe('live streams', () => {
  let close: () => Promise<void> = async () => {};
  afterEach(() => close());

  async function start(corsOrigins: string[] = []) {
    const liveUpdates = createLiveUpdates();
    const app = buildApp({ liveUpdates, corsOrigins });
    const base = await app.listen({ port: 0, host: '127.0.0.1' });
    close = () => app.close();
    return { app, liveUpdates, base };
  }

  // Opens a stream and returns a function that waits for the next message
  // (the text between blank lines).
  async function open(url: string) {
    const abort = new AbortController();
    const res = await fetch(url, { signal: abort.signal });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    let buffered = '';

    async function next(): Promise<string> {
      while (!buffered.includes('\n\n')) {
        const { value, done } = await reader.read();
        if (done) throw new Error('stream ended');
        buffered += value;
      }
      const end = buffered.indexOf('\n\n');
      const message = buffered.slice(0, end);
      buffered = buffered.slice(end + 2);
      return message;
    }
    return { res, next, abort: () => abort.abort() };
  }

  // Waits until `check` passes; the server notices connects and hang-ups
  // slightly after the client does.
  async function eventually(check: () => void) {
    for (let i = 0; ; i++) {
      try {
        return check();
      } catch (err) {
        if (i > 50) throw err;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
  }

  it('lets the configured apps open a stream from a browser, and no other site', async () => {
    const APP = 'https://stallcall.pages.dev';
    const { base } = await start([APP]);
    const stall = crypto.randomUUID();

    const allowed = await fetch(`${base}/streams/stalls/${stall}`, { headers: { origin: APP } });
    const other = await fetch(`${base}/streams/stalls/${stall}`, {
      headers: { origin: 'https://evil.example' },
    });

    // Set by the CORS plugin, and kept although the stream writes its own headers.
    expect(allowed.headers.get('access-control-allow-origin')).toBe(APP);
    expect(allowed.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(other.headers.get('access-control-allow-origin')).toBeNull();
    await allowed.body?.cancel();
    await other.body?.cancel();
  });

  it.each([
    ['stall', `/streams/stalls/${STALL}`],
    ['checkout', `/streams/checkouts/${CHECKOUT}`],
    ['order', `/streams/orders/${ORDER}`],
  ])('sends an order-changed message to a %s watcher', async (_, path) => {
    const { liveUpdates, base } = await start();
    const stream = await open(base + path);

    expect(stream.res.status).toBe(200);
    expect(stream.res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(stream.res.headers.get('cache-control')).toBe('no-cache');
    // First, how long to wait before reconnecting.
    expect(await stream.next()).toBe(`retry: ${RETRY_MS}`);

    await eventually(() => expect(liveUpdates.watcherCount).toBe(1));
    liveUpdates.publish(event('READY'));

    const message = (await stream.next()).split('\n');
    expect(message[0]).toBe('event: order-changed');
    expect(JSON.parse(message[1]!.replace(/^data: /, ''))).toEqual({
      orderId: ORDER,
      stallId: STALL,
      checkoutId: CHECKOUT,
      status: 'READY',
    });
    stream.abort();
  });

  it('stops watching when the browser hangs up', async () => {
    const { liveUpdates, base } = await start();
    const stream = await open(`${base}/streams/stalls/${STALL}`);
    await eventually(() => expect(liveUpdates.watcherCount).toBe(1));

    stream.abort();

    await eventually(() => expect(liveUpdates.watcherCount).toBe(0));
  });

  it('ends open streams when the server shuts down', async () => {
    const { app, liveUpdates, base } = await start();
    const stream = await open(`${base}/streams/stalls/${STALL}`);
    await stream.next(); // retry line

    await app.close();

    await expect(stream.next()).rejects.toThrow('stream ended');
    expect(liveUpdates.watcherCount).toBe(0);
  });

  it('rejects an id that is not a UUID', async () => {
    const { app } = await start();
    const res = await app.inject({ method: 'GET', url: '/streams/stalls/not-a-uuid' });

    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe('id must be a UUID');
  });
});
