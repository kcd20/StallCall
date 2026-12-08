import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Stall } from './api.ts';
import {
  CHECKOUT_ID,
  LAKSA_STALL_ID,
  makeCheckout,
  makePayment,
  makeStall,
  PAYMENT_ID,
} from './fixtures.ts';
import { jsonResponse, mockFetch, renderApp } from './test-utils.tsx';

const PAY_URL = `/checkouts/${CHECKOUT_ID}/pay`;
const START_PAYMENT = 'POST /api/payment/payments';
const FINISH = (id = PAYMENT_ID) => `POST /api/payment/payments/${id}/mock-result`;
const CHECKOUT_URL = `/api/order/checkouts/${CHECKOUT_ID}`;
const STALLS_URL = '/api/menu/stalls';

function stallSummaries(): Stall[] {
  const { dishes: _rice, ...rice } = makeStall();
  const { dishes: _laksa, ...laksa } = makeStall({
    id: LAKSA_STALL_ID,
    name: 'Katong Laksa',
    stallNumber: '#01-42',
  });
  return [rice, laksa];
}

// order-service and menu-service, as they answer for an unpaid checkout.
const unpaidCheckout = {
  [CHECKOUT_URL]: () => jsonResponse(makeCheckout(['PENDING_PAYMENT', 'PENDING_PAYMENT'])),
  [STALLS_URL]: () => jsonResponse({ stalls: stallSummaries() }),
};

const payButton = () => screen.findByRole('button', { name: /^Pay/ });

afterEach(() => {
  vi.useRealTimers();
});

describe('PayScreen', () => {
  it("starts a payment for the checkout and shows what it's for", async () => {
    let sentBody: unknown;
    mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: (_url, init) => {
        sentBody = JSON.parse(String(init?.body));
        return jsonResponse(makePayment(), 201);
      },
    });

    renderApp(PAY_URL);

    expect(await payButton()).toHaveAccessibleName('Pay S$20.50');
    // Only the checkout: payment-service works out the amount itself.
    expect(sentBody).toEqual({ checkoutId: CHECKOUT_ID });
    const summary = screen.getByRole('region', { name: 'What you’re paying for' });
    expect(await within(summary).findByText('Ah Kow Chicken Rice')).toBeInTheDocument();
    expect(summary).toHaveTextContent('A001');
    expect(summary).toHaveTextContent('Katong Laksa A002S$6.50');
    expect(screen.getByText(/no real money moves/)).toBeInTheDocument();
    expect(screen.getByText(/^Pay by 5:42 pm\./)).toBeInTheDocument();
  });

  it('says it is too late once the deadline has passed, and offers to order again', async () => {
    mockFetch({
      [CHECKOUT_URL]: () =>
        jsonResponse({
          ...makeCheckout(['PENDING_PAYMENT', 'PENDING_PAYMENT']),
          expiresAt: '2026-01-01T09:42:00.000Z',
        }),
      [STALLS_URL]: () => jsonResponse({ stalls: stallSummaries() }),
      [START_PAYMENT]: () =>
        jsonResponse(
          { statusCode: 409, message: 'This checkout has expired; place the order again' },
          409,
        ),
    });

    renderApp(PAY_URL);

    expect(await screen.findByRole('heading', { name: 'Too late to pay' })).toBeInTheDocument();
    expect(screen.getByText(/weren’t paid for by 5:42 pm/)).toHaveTextContent(
      'You haven’t been charged.',
    );
    expect(screen.getByRole('link', { name: 'Order again' })).toHaveAttribute('href', '/');
  });

  it('switches to "too late" by itself when the deadline passes while it is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2099-01-01T09:41:58.000Z'));
    mockFetch({ ...unpaidCheckout, [START_PAYMENT]: () => jsonResponse(makePayment(), 201) });
    renderApp(PAY_URL);
    await payButton();

    await vi.advanceTimersByTimeAsync(5_000);

    expect(await screen.findByRole('heading', { name: 'Too late to pay' })).toBeInTheDocument();
  });

  it('explains when Pay is pressed just after the deadline, instead of offering a retry', async () => {
    // A minute before the deadline when the screen opens…
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2099-01-01T09:41:00.000Z'));
    mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: () => jsonResponse(makePayment(), 201),
      // payment-service failed it: finished after its deadline.
      [FINISH()]: () =>
        jsonResponse(
          makePayment({
            status: 'FAILED',
            failureReason: 'Checkout expired',
            updatedAt: '2099-01-01T09:43:00.000Z',
          }),
        ),
    });
    renderApp(PAY_URL);
    const user = userEvent.setup();
    const pay = await payButton();

    // …and a minute after it when Pay is pressed.
    vi.setSystemTime(new Date('2099-01-01T09:43:00.000Z'));
    await user.click(pay);

    expect(await screen.findByRole('heading', { name: 'Too late to pay' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('pays, then opens the tracker saying the orders are on their way', async () => {
    let outcome: unknown;
    mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: () => jsonResponse(makePayment(), 201),
      [FINISH()]: (_url, init) => {
        outcome = JSON.parse(String(init?.body));
        return jsonResponse(makePayment({ status: 'SUCCEEDED' }));
      },
    });
    renderApp(PAY_URL);
    const user = userEvent.setup();

    await user.click(await payButton());

    expect(await screen.findByRole('heading', { name: 'Your orders' })).toBeInTheDocument();
    expect(outcome).toEqual({ outcome: 'pay' });
    expect(screen.getByRole('status')).toHaveTextContent(
      'Payment received. Sending your orders to the stalls…',
    );
    // Not asked to pay again while the orders catch up.
    expect(screen.queryByRole('link', { name: /^Pay/ })).not.toBeInTheDocument();
  });

  it('explains a declined payment and starts a new one to try again', async () => {
    const retryId = '6f1c2a4e-0000-4000-8000-0000000000a2';
    const started = mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: [
        () => jsonResponse(makePayment(), 201),
        () => jsonResponse(makePayment({ id: retryId }), 201),
      ],
      [FINISH()]: () =>
        jsonResponse(makePayment({ status: 'FAILED', failureReason: 'Card declined' })),
      [FINISH(retryId)]: () => jsonResponse(makePayment({ id: retryId, status: 'SUCCEEDED' })),
    });
    renderApp(PAY_URL);
    const user = userEvent.setup();

    await payButton();
    await user.click(screen.getByRole('button', { name: 'Decline (test a failed payment)' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Card declined. You haven’t been charged.',
    );
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    // The new attempt pays fine.
    await user.click(await payButton());
    expect(await screen.findByRole('heading', { name: 'Your orders' })).toBeInTheDocument();
    const starts = started.mock.calls.filter(
      ([url, init]) => String(url).endsWith('/payments') && init?.method === 'POST',
    );
    expect(starts).toHaveLength(2);
  });

  it('says so when the checkout is already paid, with a way to the orders', async () => {
    mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: () =>
        jsonResponse({ statusCode: 409, message: 'This checkout is already paid' }, 409),
    });

    renderApp(PAY_URL);

    expect(await screen.findByRole('heading', { name: 'Nothing to pay' })).toBeInTheDocument();
    expect(screen.getByText('This checkout is already paid')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View your orders' })).toHaveAttribute(
      'href',
      `/checkouts/${CHECKOUT_ID}`,
    );
  });

  it('shows not found for an unknown checkout', async () => {
    mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: () => jsonResponse({ message: 'Checkout not found' }, 404),
    });

    renderApp(PAY_URL);

    expect(await screen.findByRole('heading', { name: 'Orders not found' })).toBeInTheDocument();
  });

  it('offers a retry when payments cannot be reached, without charging', async () => {
    mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: [
        () => jsonResponse({ message: 'try again shortly' }, 503),
        () => jsonResponse(makePayment(), 201),
      ],
    });
    renderApp(PAY_URL);
    const user = userEvent.setup();

    expect(await screen.findByRole('alert')).toHaveTextContent('You haven’t been charged');
    await user.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await payButton()).toBeEnabled();
  });

  it('explains when the payment already finished elsewhere, e.g. in another tab', async () => {
    mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: () => jsonResponse(makePayment(), 201),
      [FINISH()]: () =>
        jsonResponse({ statusCode: 409, message: 'This payment has already succeeded' }, 409),
    });
    renderApp(PAY_URL);
    const user = userEvent.setup();

    await user.click(await payButton());

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This payment has already succeeded. View your orders',
    );
  });

  it('keeps the buttons when the answer to Pay gets lost, so the customer can try again', async () => {
    mockFetch({
      ...unpaidCheckout,
      [START_PAYMENT]: () => jsonResponse(makePayment(), 201),
      [FINISH()]: [
        () => Promise.reject(new TypeError('Failed to fetch')),
        () => jsonResponse(makePayment({ status: 'SUCCEEDED' })),
      ],
    });
    renderApp(PAY_URL);
    const user = userEvent.setup();

    await user.click(await payButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t reach payments');

    await user.click(await payButton());
    expect(await screen.findByRole('heading', { name: 'Your orders' })).toBeInTheDocument();
  });
});
