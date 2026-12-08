import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import App from './App.tsx';
import type { Cart } from './cart/cart.ts';
import { CartProvider } from './cart/CartProvider.tsx';

// Renders the whole app at `path`, wrapped the same way as main.tsx but with
// a router that keeps its URL in memory instead of the address bar.
export function renderApp(path = '/', { cart }: { cart?: Cart } = {}) {
  // A fresh cache per test, and no automatic retries, so errors show at once.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <CartProvider initialCart={cart}>
          <App />
        </CartProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

export function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

type Responder = (url: string, init?: RequestInit) => Response | Promise<Response>;

// Replaces the browser's fetch. Each call is answered by the route whose URL
// matches; `routes` maps a URL to a function (or a list of functions, used
// one per call, the last one repeating). A key can start with a method, as
// in 'POST /api/order/checkouts'; without one it means GET.
export function mockFetch(routes: Record<string, Responder | Responder[]>) {
  const calls = new Map<string, number>();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const key = method === 'GET' && routes[url] ? url : `${method} ${url}`;
    const route = routes[key];
    if (!route) throw new Error(`Unexpected fetch: ${method} ${url}`);
    const list = Array.isArray(route) ? route : [route];
    const n = calls.get(key) ?? 0;
    calls.set(key, n + 1);
    return list[Math.min(n, list.length - 1)]!(url, init);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

// Stands in for the browser's EventSource (jsdom has none). Each stream the
// app opens is kept in `FakeEventSource.instances`. By default it connects
// straight away, like a working notification-service; set `autoOpen` to
// false first to start with the stream down.
export class FakeEventSource extends EventTarget {
  static instances: FakeEventSource[] = [];
  static autoOpen = true;

  static reset() {
    FakeEventSource.instances = [];
    FakeEventSource.autoOpen = true;
  }

  // The most recently opened stream.
  static get latest(): FakeEventSource {
    const source = FakeEventSource.instances.at(-1);
    if (!source) throw new Error('No EventSource was opened');
    return source;
  }

  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;

  readonly url: string;

  constructor(url: string) {
    super();
    this.url = url;
    FakeEventSource.instances.push(this);
    if (FakeEventSource.autoOpen) queueMicrotask(() => this.open());
  }

  // The stream (re)connects.
  open() {
    if (!this.closed) this.onopen?.(new Event('open'));
  }

  // The stream drops; a real browser would then retry by itself.
  fail() {
    if (!this.closed) this.onerror?.(new Event('error'));
  }

  // notification-service sends an order-changed message.
  sendChange(change: { orderId: string; stallId: string; status: string }) {
    if (this.closed) return;
    const data = JSON.stringify({ checkoutId: null, ...change });
    this.dispatchEvent(new MessageEvent('order-changed', { data }));
  }

  close() {
    this.closed = true;
  }
}
