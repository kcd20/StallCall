import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import App from './App.tsx';
import { CartProvider } from './cart/CartProvider.tsx';

// Renders the whole app at `path`, wrapped the same way as main.tsx but with
// a router that keeps its URL in memory instead of the address bar.
export function renderApp(path = '/') {
  // A fresh cache per test, and no automatic retries, so errors show at once.
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <CartProvider>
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

type Responder = (url: string) => Response | Promise<Response>;

// Replaces the browser's fetch. Each call is answered by the route whose URL
// matches; `routes` maps a URL to a function (or a list of functions, used
// one per call, the last one repeating).
export function mockFetch(routes: Record<string, Responder | Responder[]>) {
  const calls = new Map<string, number>();
  const fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const route = routes[url];
    if (!route) throw new Error(`Unexpected fetch: ${url}`);
    const list = Array.isArray(route) ? route : [route];
    const n = calls.get(url) ?? 0;
    calls.set(url, n + 1);
    return list[Math.min(n, list.length - 1)]!(url);
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
