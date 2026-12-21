// Load test: does StallCall cope with a busy lunch hour?
//
// 20 customers ordering at once, held for 3 minutes, with a tablet open at
// 10 stalls. It passes only if the thresholds below hold: answers stay fast,
// almost nothing fails, and every paid order reaches its stall.
//
//   k6 run scripts/load/load.js
//
// Needs the services running with mock payments (PAYMENT_PROVIDER=mock, as in
// .env.example) and k6 installed (https://grafana.com/docs/k6/latest/set-up/).
// To watch it live at http://localhost:5665, run it as
// K6_WEB_DASHBOARD=true k6 run ...

import { customer, loadMenu, stallTablet } from './journey.js';

export const options = {
  scenarios: {
    customers: {
      executor: 'ramping-vus',
      exec: 'customers',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 20 }, // the lunch crowd arrives
        { duration: '3m', target: 20 }, // and stays
        { duration: '30s', target: 0 }, // and leaves
      ],
      gracefulRampDown: '40s', // let a customer who just paid see their order arrive
    },
    tablets: {
      executor: 'constant-vus',
      exec: 'tablets',
      vus: 10,
      duration: '4m',
    },
  },
  thresholds: {
    // 95% of requests answer within half a second, 99% within one.
    http_req_duration: ['p(95)<500', 'p(99)<1000'],
    // Fewer than 1% of requests fail.
    http_req_failed: ['rate<0.01'],
    // Every step a customer takes works (placing, paying, ...).
    checks: ['rate>0.99'],
    // Every paid order reaches its stall, and quickly.
    paid_orders_delivered: ['rate==1'],
    payment_to_kitchen: ['p(95)<2000'],
  },
};

export const setup = loadMenu;
export const customers = customer;
export const tablets = stallTablet;
