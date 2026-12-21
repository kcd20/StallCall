// Stress test: how much can StallCall take, and what happens when it's too much?
//
// The same customers as the load test, but more of them every minute, well
// past what a hawker centre would see, then a sudden drop back to a few to
// check it recovers by itself. It isn't meant to pass: read the results for
// where response times start climbing and requests start failing.
//
// Only one threshold can fail it: every paid order must still reach its
// stall. Being slow under overload is fine; losing a paid order isn't.
//
//   k6 run scripts/load/stress.js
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
        { duration: '30s', target: 20 }, // normal lunch crowd (the load test)
        { duration: '1m', target: 20 },
        { duration: '30s', target: 100 }, // busier than any real day
        { duration: '1m', target: 100 },
        { duration: '30s', target: 300 },
        { duration: '1m', target: 300 },
        { duration: '30s', target: 600 }, // far past it
        { duration: '1m', target: 600 },
        { duration: '30s', target: 1000 },
        { duration: '1m', target: 1000 },
        { duration: '10s', target: 5 }, // the crowd vanishes...
        { duration: '1m', target: 5 }, // ...does it recover by itself?
        { duration: '10s', target: 0 },
      ],
      gracefulRampDown: '40s',
    },
    tablets: {
      executor: 'constant-vus',
      exec: 'tablets',
      vus: 10,
      duration: '9m',
    },
  },
  // Response times and failures have no threshold here: any crossed threshold
  // fails the run, and overload is the point. The summary still reports them.
  thresholds: {
    paid_orders_delivered: ['rate==1'],
  },
};

export const setup = loadMenu;
export const customers = customer;
export const tablets = stallTablet;
