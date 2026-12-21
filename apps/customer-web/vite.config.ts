import react from '@vitejs/plugin-react';
import { securityHeaders } from '@stallcall/ui/vite-security-headers';
import { defineConfig } from 'vitest/config';

// In development the browser only talks to Vite (port 5173), and Vite passes
// /api/... requests on to the services. To the browser everything comes from
// one origin, so there is no CORS to set up.
//   /api/menu/stalls      → http://localhost:4001/stalls
//   /api/order/orders/123 → http://localhost:4002/orders/123
//   /api/payment/payments → http://localhost:4003/payments
//   /api/live/streams/... → http://localhost:4004/streams/... (live updates)
function proxyTo(prefix: string, target: string) {
  return {
    [prefix]: { target, rewrite: (path: string) => path.slice(prefix.length) },
  };
}

export default defineConfig({
  // securityHeaders: writes dist/_headers (CSP and friends) for Cloudflare.
  plugins: [react(), securityHeaders()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      ...proxyTo('/api/menu', 'http://localhost:4001'),
      ...proxyTo('/api/order', 'http://localhost:4002'),
      ...proxyTo('/api/payment', 'http://localhost:4003'),
      ...proxyTo('/api/live', 'http://localhost:4004'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-setup.ts'],
  },
});
