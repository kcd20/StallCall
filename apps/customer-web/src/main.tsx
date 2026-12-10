import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WakeBanner } from '@stallcall/ui';
import { BrowserRouter } from 'react-router';
import '@stallcall/ui/tokens.css';
import './index.css';
import { WAKE_URLS } from './api.ts';
import App from './App.tsx';
import { CartProvider } from './cart/CartProvider.tsx';
import { retryDelay, shouldRetry } from './retry.ts';

// Holds every fetched result (the "cache") and decides when to refetch.
// Network and server failures are retried before showing an error; the
// server's own answers (4xx) are shown straight away.
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: shouldRetry, retryDelay } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Outside the app itself, so the app's tests don't wake anything. */}
    {/* Once sleeping services are up, load at once what couldn't load yet. */}
    <WakeBanner
      urls={WAKE_URLS}
      onAwake={() => void queryClient.refetchQueries({ type: 'active' })}
    />
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <CartProvider>
          <App />
        </CartProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
