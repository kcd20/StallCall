// End-to-end check of paying for an order, and of the refund when a stall
// cancels a paid one, against the real running services: order-service,
// payment-service and notification-service, with Postgres and RabbitMQ
// between them. CI's e2e job starts them and runs this; it plays the customer
// (and the stall) and fails loudly if any step goes wrong.
//
// It also checks that a checkout nobody pays for expires. That waits for the
// real deadline, so it only runs when the services give customers a minute
// or less to pay (CI sets CHECKOUT_PAY_MINUTES=0.25); otherwise it's skipped.
//
//   node scripts/e2e-payment.mjs
//
// Each service's address can be changed with MENU_SERVICE_URL,
// ORDER_SERVICE_URL, PAYMENT_SERVICE_URL and NOTIFICATION_SERVICE_URL. Plain
// Node, no packages. The menu must have at least two open stalls (the seed does).

const MENU = process.env.MENU_SERVICE_URL ?? 'http://localhost:4001';
const ORDER = process.env.ORDER_SERVICE_URL ?? 'http://localhost:4002';
const PAYMENT = process.env.PAYMENT_SERVICE_URL ?? 'http://localhost:4003';
const LIVE = process.env.NOTIFICATION_SERVICE_URL ?? 'http://localhost:4004';

const CUSTOMER = 'E2E check';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function pass(message) {
  console.log(`  ✓ ${message}`);
}

async function call(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON; `text` is kept for the error message.
  }
  return { status: res.status, body: json, text };
}

async function expectStatus(expected, method, url, body) {
  const res = await call(method, url, body);
  check(
    res.status === expected,
    `${method} ${url} answered ${res.status}, expected ${expected}: ${res.text}`,
  );
  return res.body;
}

// Asks again until `get` returns something truthy, or gives up after `ms`.
async function eventually(what, get, ms = 15_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await get();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`Timed out after ${ms / 1000}s waiting for ${what}`);
    await sleep(200);
  }
}

async function waitForHealth(name, base) {
  await eventually(
    `${name} to be up at ${base}`,
    async () => {
      try {
        return (await fetch(`${base}/health`)).ok;
      } catch {
        return false; // not listening yet
      }
    },
    60_000,
  );
  pass(`${name} is up`);
}

// Listens to notification-service's live stream for a checkout, the way the
// customer's tracker does, and collects every "order-changed" message.
async function watchCheckout(checkoutId) {
  const controller = new AbortController();
  const res = await fetch(`${LIVE}/streams/checkouts/${checkoutId}`, {
    signal: controller.signal,
  });
  check(res.ok, `The live stream answered ${res.status}`);
  const changes = [];
  const reading = (async () => {
    const decoder = new TextDecoder();
    let buffer = '';
    try {
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk, { stream: true });
        // Messages are separated by a blank line.
        let end;
        while ((end = buffer.indexOf('\n\n')) !== -1) {
          const message = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const lines = message.split('\n');
          const data = lines.find((line) => line.startsWith('data: '));
          if (lines.includes('event: order-changed') && data)
            changes.push(JSON.parse(data.slice(6)));
        }
      }
    } catch (err) {
      if (err.name !== 'AbortError') throw err;
    }
  })();
  return {
    changes,
    async stop() {
      controller.abort();
      await reading;
    },
  };
}

// Two open stalls from the real menu and an available dish from each: what a
// customer could order right now. order-service prices them from the menu.
async function pickDishes() {
  const { stalls } = await expectStatus(200, 'GET', `${MENU}/stalls`);
  const picked = [];
  for (const { id, isOpen } of stalls) {
    if (!isOpen) continue;
    const stall = await expectStatus(200, 'GET', `${MENU}/stalls/${id}`);
    const dish = stall.dishes.find((d) => d.isAvailable);
    if (dish) picked.push({ stall, dish });
    if (picked.length === 2) return picked;
  }
  throw new Error('The menu needs at least two open stalls with a dish available');
}

// Two of the first dish and one of the second.
function placeCheckout([first, second]) {
  return expectStatus(201, 'POST', `${ORDER}/checkouts`, {
    customerName: CUSTOMER,
    orders: [
      { stallId: first.stall.id, items: [{ dishId: first.dish.id, quantity: 2 }] },
      { stallId: second.stall.id, items: [{ dishId: second.dish.id, quantity: 1 }] },
    ],
  });
}

const statuses = async (checkoutId) =>
  (await expectStatus(200, 'GET', `${ORDER}/checkouts/${checkoutId}`)).orders.map(
    (order) => order.status,
  );

async function main() {
  console.log('Waiting for the services');
  await waitForHealth('menu-service', MENU);
  await waitForHealth('order-service', ORDER);
  await waitForHealth('payment-service', PAYMENT);
  await waitForHealth('notification-service', LIVE);

  // Placed first, so its deadline runs out while the main flow is checked.
  console.log('Another customer places orders, starts paying, and walks away');
  const dishes = await pickDishes();
  const abandoned = await placeCheckout(dishes);
  const abandonedPayment = await expectStatus(201, 'POST', `${PAYMENT}/payments`, {
    checkoutId: abandoned.id,
  });
  const abandonedStream = await watchCheckout(abandoned.id);
  const secondsToPay = Math.round((Date.parse(abandoned.expiresAt) - Date.now()) / 1000);
  check(secondsToPay > 0, `A new checkout should have time to pay, not ${secondsToPay}s`);
  pass(`checkout ${abandoned.id} must be paid within ${secondsToPay}s`);

  console.log('A customer places orders at two stalls');
  const checkout = await placeCheckout(dishes);
  const expected = 2 * dishes[0].dish.priceCents + dishes[1].dish.priceCents;
  check(
    checkout.totalCents === expected,
    `Expected the menu's total of ${expected} cents, got ${checkout.totalCents}`,
  );
  check(
    checkout.orders.every((order) => order.status === 'PENDING_PAYMENT'),
    'New orders should wait for payment',
  );
  const total = (expected / 100).toFixed(2);
  pass(`checkout ${checkout.id}: 2 orders awaiting payment, S$${total} as the menu prices them`);
  const stream = await watchCheckout(checkout.id);
  pass('the tracker is listening for live updates');

  console.log('The first payment is declined');
  const first = await expectStatus(201, 'POST', `${PAYMENT}/payments`, { checkoutId: checkout.id });
  check(
    first.amountCents === checkout.totalCents,
    `Payment is for ${first.amountCents} cents, but the checkout total is ${checkout.totalCents}`,
  );
  pass('payment-service charges the total from order-service');
  const declined = await expectStatus(200, 'POST', `${PAYMENT}/payments/${first.id}/mock-result`, {
    outcome: 'decline',
  });
  check(declined.status === 'FAILED', `Expected FAILED, got ${declined.status}`);
  // Give the PaymentFailed event time to go through, then check it changed nothing.
  await sleep(1500);
  check(
    (await statuses(checkout.id)).every((status) => status === 'PENDING_PAYMENT'),
    'A declined payment must not send the orders to the stalls',
  );
  pass('declined: the orders still wait for payment');

  console.log('The customer tries again and pays');
  const retry = await expectStatus(201, 'POST', `${PAYMENT}/payments`, { checkoutId: checkout.id });
  check(retry.id !== first.id, 'Trying again should start a new payment');
  const paid = await expectStatus(200, 'POST', `${PAYMENT}/payments/${retry.id}/mock-result`, {
    outcome: 'pay',
  });
  check(paid.status === 'SUCCEEDED', `Expected SUCCEEDED, got ${paid.status}`);
  const started = Date.now();
  await eventually('the orders to reach the stalls', async () =>
    (await statuses(checkout.id)).every((status) => status === 'RECEIVED'),
  );
  pass(`both orders reached the stalls ${Date.now() - started} ms after paying`);
  const orderIds = checkout.orders.map((order) => order.id);
  await eventually('the live stream to report both orders', async () =>
    orderIds.every((id) =>
      stream.changes.some((change) => change.orderId === id && change.status === 'RECEIVED'),
    ),
  );
  await stream.stop();
  pass("the customer's tracker heard about both orders live");

  console.log('One stall cancels its paid order: that money goes back');
  const [kept, cancelled] = checkout.orders;
  const afterCancel = await expectStatus(200, 'PATCH', `${ORDER}/orders/${cancelled.id}/status`, {
    status: 'CANCELLED',
  });
  check(
    afterCancel.refund?.amountCents === cancelled.totalCents,
    `Cancelling should owe the order's ${cancelled.totalCents} cents back, got ${JSON.stringify(afterCancel.refund)}`,
  );
  pass(`a refund of S$${(cancelled.totalCents / 100).toFixed(2)} is owed at once`);
  const refundStarted = Date.now();
  await eventually('payment-service to make the refund', async () => {
    const order = await expectStatus(200, 'GET', `${ORDER}/orders/${cancelled.id}`);
    return order.refund?.status === 'REFUNDED';
  });
  pass(`refunded ${Date.now() - refundStarted} ms later, via RabbitMQ and payment-service`);
  const other = await expectStatus(200, 'GET', `${ORDER}/orders/${kept.id}`);
  check(
    other.status === 'RECEIVED' && other.refund === null,
    `The other stall's order should be untouched, got ${other.status} ${JSON.stringify(other.refund)}`,
  );
  pass("the other stall's order carries on, with nothing refunded");

  console.log('Safety rules');
  const again = await expectStatus(409, 'POST', `${PAYMENT}/payments`, {
    checkoutId: checkout.id,
  });
  pass(`a paid checkout can't be paid again ("${again.message}")`);
  await expectStatus(409, 'POST', `${PAYMENT}/payments/${retry.id}/mock-result`, {
    outcome: 'decline',
  });
  pass("a finished payment can't be changed");
  const unpaid = await placeCheckout(dishes);
  await expectStatus(409, 'PATCH', `${ORDER}/orders/${unpaid.orders[0].id}/status`, {
    status: 'RECEIVED',
  });
  pass("an unpaid order can't be accepted by hand");

  if (secondsToPay > 60) {
    await abandonedStream.stop();
    console.log(
      `\nSkipped the expiry check: customers have ${secondsToPay}s to pay. ` +
        'Run the services with CHECKOUT_PAY_MINUTES=0.25 and CHECKOUT_EXPIRY_GRACE_MINUTES=0.05 to include it.',
    );
  } else {
    console.log('The abandoned checkout expires');
    const late = Date.parse(abandoned.expiresAt) + 500 - Date.now();
    if (late > 0) await sleep(late);
    const refused = await expectStatus(409, 'POST', `${PAYMENT}/payments`, {
      checkoutId: abandoned.id,
    });
    pass(`no new payment after the deadline ("${refused.message}")`);
    const tooLate = await expectStatus(
      200,
      'POST',
      `${PAYMENT}/payments/${abandonedPayment.id}/mock-result`,
      { outcome: 'pay' },
    );
    check(
      tooLate.status === 'FAILED' && tooLate.failureReason === 'Checkout expired',
      `Paying after the deadline should fail with "Checkout expired", got ${tooLate.status} ${tooLate.failureReason}`,
    );
    pass('paying after the deadline fails, and nothing is charged');
    const started = Date.now();
    await eventually(
      'the abandoned orders to be cancelled',
      async () => {
        const after = await expectStatus(200, 'GET', `${ORDER}/checkouts/${abandoned.id}`);
        return (
          after.expiredAt !== null && after.orders.every((order) => order.status === 'CANCELLED')
        );
      },
      60_000,
    );
    pass(`order-service cancelled the orders ${Date.now() - started} ms later`);
    await eventually('the live stream to report the cancellations', async () =>
      abandoned.orders.every((order) =>
        abandonedStream.changes.some(
          (change) => change.orderId === order.id && change.status === 'CANCELLED',
        ),
      ),
    );
    await abandonedStream.stop();
    pass("the customer's tracker heard about it live");
  }

  console.log('\nPaying and refunding work end to end.');
}

try {
  await main();
  process.exit(0); // don't wait for idle connections to close
} catch (err) {
  console.error(`\n  ✗ ${err.message}`);
  process.exit(1);
}
