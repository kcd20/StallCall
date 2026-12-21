// What one simulated customer and one stall tablet do, shared by load.js and
// stress.js. k6 runs many copies of these at once ("virtual users") and
// measures every request.
//
// Each service's address can be changed with MENU_SERVICE_URL,
// ORDER_SERVICE_URL and PAYMENT_SERVICE_URL (k6 -e NAME=value, or the
// environment). Payments must use the mock provider (PAYMENT_PROVIDER=mock),
// which lets the script choose "pay".

import http from 'k6/http';
import { check, fail, group, sleep } from 'k6';
import { Rate, Trend } from 'k6/metrics';

const MENU = __ENV.MENU_SERVICE_URL || 'http://localhost:4001';
const ORDER = __ENV.ORDER_SERVICE_URL || 'http://localhost:4002';
const PAYMENT = __ENV.PAYMENT_SERVICE_URL || 'http://localhost:4003';

// How long a paid order waits before payment-service's PaymentSucceeded event
// has gone through RabbitMQ and order-service has sent it to the stall.
const paymentToKitchen = new Trend('payment_to_kitchen', true);
// Whether every paid order reached its stall. Below 100% means paid orders
// were lost or stuck, the one thing that must never happen.
const paidOrdersDelivered = new Rate('paid_orders_delivered');

// Give up waiting for a paid order to reach the stall after this long.
const KITCHEN_TIMEOUT_SECONDS = 30;

const JSON_HEADERS = { headers: { 'Content-Type': 'application/json' } };

// Requests are grouped in the results by route, not by each id in the URL.
const tagged = (name) => ({ tags: { name } });

function post(url, body, name) {
  return http.post(url, JSON.stringify(body), { ...JSON_HEADERS, ...tagged(name) });
}

// Runs once before the test: the open stalls with an available dish, so
// every customer orders something the menu will accept.
export function loadMenu() {
  const res = http.get(`${MENU}/stalls`);
  if (res.status !== 200) fail(`GET /stalls answered ${res.status}: is menu-service up?`);
  const menu = [];
  for (const { id, isOpen } of res.json('stalls')) {
    if (!isOpen) continue;
    const stall = http.get(`${MENU}/stalls/${id}`).json();
    const dishes = stall.dishes.filter((dish) => dish.isAvailable).map((dish) => dish.id);
    if (dishes.length) menu.push({ id, dishes });
  }
  if (menu.length < 2) fail('The menu needs at least two open stalls with a dish available');
  return menu;
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];

// A customer browses, orders from one or two stalls, pays, and waits for the
// orders to reach the stalls, pausing like a person would between steps.
export function customer(menu) {
  group('browse', () => {
    check(http.get(`${MENU}/stalls`, tagged('GET /stalls')), {
      'stalls listed': (r) => r.status === 200,
    });
    sleep(1);
    check(http.get(`${MENU}/stalls/${pick(menu).id}`, tagged('GET /stalls/:id')), {
      'menu shown': (r) => r.status === 200,
    });
    sleep(1);
  });

  // Mostly one stall, sometimes two: the multi-stall cart.
  const first = pick(menu);
  let second = pick(menu);
  const stalls = Math.random() < 0.3 && second.id !== first.id ? [first, second] : [first];

  const checkout = group('checkout', () => {
    const res = post(
      `${ORDER}/checkouts`,
      {
        customerName: `Load test ${__VU}`,
        orders: stalls.map((stall) => ({
          stallId: stall.id,
          items: [{ dishId: pick(stall.dishes), quantity: 1 + Math.floor(Math.random() * 2) }],
        })),
      },
      'POST /checkouts',
    );
    return check(res, { 'checkout placed': (r) => r.status === 201 }) ? res.json() : null;
  });
  if (!checkout) return;
  sleep(1);

  const paid = group('pay', () => {
    const started = post(`${PAYMENT}/payments`, { checkoutId: checkout.id }, 'POST /payments');
    if (!check(started, { 'payment started': (r) => r.status === 201 })) return false;
    const result = post(
      `${PAYMENT}/payments/${started.json('id')}/mock-result`,
      { outcome: 'pay' },
      'POST /payments/:id/mock-result',
    );
    return check(result, {
      'payment succeeded': (r) => r.status === 200 && r.json('status') === 'SUCCEEDED',
    });
  });
  if (!paid) return;

  // The customer's tracker: ask until every order is with its stall.
  group('track', () => {
    const paidAt = Date.now();
    const deadline = paidAt + KITCHEN_TIMEOUT_SECONDS * 1000;
    let delivered = false;
    while (Date.now() < deadline) {
      const res = http.get(`${ORDER}/checkouts/${checkout.id}`, tagged('GET /checkouts/:id'));
      if (res.status === 200 && res.json('orders').every((o) => o.status === 'RECEIVED')) {
        delivered = true;
        break;
      }
      sleep(0.25);
    }
    if (delivered) paymentToKitchen.add(Date.now() - paidAt);
    paidOrdersDelivered.add(delivered);
  });
  sleep(2);
}

// A stall's tablet refreshing its board. The real dashboard gets live
// updates over SSE and refreshes now and then as a safety net; this is that
// refresh.
export function stallTablet(menu) {
  const stall = menu[(__VU - 1) % menu.length];
  check(http.get(`${ORDER}/stalls/${stall.id}/orders`, tagged('GET /stalls/:id/orders')), {
    'board loaded': (r) => r.status === 200,
  });
  sleep(5);
}
