import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import '@stallcall/ui/tokens.css';
import './index.css';
import App from './App.tsx';
import { CartProvider } from './cart/CartProvider.tsx';

// Holds every fetched result (the "cache") and decides when to refetch.
// Failed requests are retried 3 times by default before showing an error.
const queryClient = new QueryClient();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <CartProvider>
          <App />
        </CartProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
