import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WakeBanner } from '@stallcall/ui';
import { BrowserRouter } from 'react-router';
import '@stallcall/ui/tokens.css';
import './index.css';
import { HEALTH_URLS } from './api.ts';
import App from './App.tsx';

// Holds every fetched result (the "cache") and decides when to refetch.
// Failed requests are retried 3 times by default before showing an error.
const queryClient = new QueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* Outside the app itself, so the app's tests don't wake anything. */}
    <WakeBanner healthUrls={HEALTH_URLS} />
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
