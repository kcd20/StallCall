import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@stallcall/ui';
import { Link, useNavigate, useParams } from 'react-router';
import {
  ApiError,
  fetchCheckout,
  fetchStalls,
  finishMockPayment,
  startPayment,
  type Payment,
} from './api.ts';
import { BackLink } from './BackLink.tsx';
import { Message } from './Message.tsx';
import { formatPrice } from './money.ts';
import styles from './PayScreen.module.css';

// Pays for a checkout, at /checkouts/:checkoutId/pay. With the mock provider
// there is no card form: "Pay" and "Decline" stand in for what a real
// provider (Stripe, later) would decide. A declined payment can be tried again.
export function PayScreen() {
  const { checkoutId = '' } = useParams();
  const navigate = useNavigate();
  const trackerUrl = `/checkouts/${checkoutId}`;

  // Starting is safe to repeat: payment-service hands back the checkout's
  // pending payment if it has one. So it runs as a query (once per visit),
  // and "Try again" after a decline simply runs it again for a new attempt.
  const started = useQuery({
    queryKey: ['payment', checkoutId],
    queryFn: () => startPayment(checkoutId),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const checkout = useQuery({
    queryKey: ['checkout', checkoutId],
    queryFn: () => fetchCheckout(checkoutId),
  });
  const stalls = useQuery({ queryKey: ['stalls'], queryFn: fetchStalls });

  const finish = useMutation({
    mutationFn: ({ payment, outcome }: { payment: Payment; outcome: 'pay' | 'decline' }) =>
      finishMockPayment(payment.id, outcome),
    onSuccess: (payment) => {
      if (payment.status === 'SUCCEEDED') {
        // The orders reach the stalls a moment later (payment-service tells
        // order-service), so the tracker says so until they do.
        navigate(trackerUrl, { replace: true, state: { justPaid: true } });
      }
    },
  });

  function tryAgain() {
    finish.reset();
    void started.refetch();
  }

  if (started.isPending) {
    return (
      <p role="status" className={styles.loading}>
        Getting your payment ready…
      </p>
    );
  }

  if (!started.data) {
    const error = started.error instanceof ApiError ? started.error : null;
    if (error?.status === 400 || error?.status === 404) {
      return (
        <Message title="Orders not found">
          <p>Check the link, or ask the stalls.</p>
          <BackLink to="/" label="Back to stalls" />
        </Message>
      );
    }
    // Already paid, or an order was cancelled so the total no longer holds.
    if (error?.status === 409) {
      return (
        <Message title="Nothing to pay">
          <p>{error.serverMessage ?? 'These orders can’t be paid for now.'}</p>
          <Link to={trackerUrl} className={styles.textLink}>
            View your orders
          </Link>
        </Message>
      );
    }
    return (
      <Message title="Couldn’t start your payment" alert>
        <p>You haven’t been charged. Check your connection and try again.</p>
        <Button variant="secondary" onClick={tryAgain} disabled={started.isFetching}>
          {started.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Message>
    );
  }

  // The latest word on this attempt: the answer to Pay/Decline once there is one.
  const payment = finish.data ?? started.data;
  const declined = payment.status === 'FAILED';
  const amount = formatPrice(payment.amountCents);
  const busy = finish.isPending || started.isFetching;
  const findStall = (id: string) => stalls.data?.find((stall) => stall.id === id);

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <BackLink to={trackerUrl} label="Your orders" />
        <div>
          <h1>Pay</h1>
          <p>Your orders go to the stalls once you pay.</p>
        </div>
      </header>

      <section className={styles.card} aria-label="What you’re paying for">
        {checkout.data && (
          <ul className={styles.orders}>
            {checkout.data.orders.map((order) => (
              <li key={order.id}>
                <span>
                  {findStall(order.stallId)?.name ?? 'Stall'}{' '}
                  <span className={styles.orderNumber}>{order.orderNumber}</span>
                </span>
                <span>{formatPrice(order.totalCents)}</span>
              </li>
            ))}
          </ul>
        )}
        <p className={styles.total}>
          <span>Total</span>
          <span className={styles.totalAmount}>{amount}</span>
        </p>
      </section>

      <p className={styles.testMode}>
        <b>Test mode.</b> No card needed and no real money moves. Choose how the payment should go.
      </p>

      {declined && (
        <p className={styles.error} role="alert">
          {payment.failureReason ?? 'Payment declined'}. You haven’t been charged.
        </p>
      )}
      {finish.isError && <FinishError error={finish.error} trackerUrl={trackerUrl} />}

      {declined ? (
        <Button variant="pay" className={styles.payButton} onClick={tryAgain} disabled={busy}>
          {started.isFetching ? 'Starting…' : 'Try again'}
        </Button>
      ) : (
        <>
          <Button
            variant="pay"
            className={styles.payButton}
            onClick={() => finish.mutate({ payment, outcome: 'pay' })}
            disabled={busy}
          >
            <span>{finish.isPending ? 'Paying…' : 'Pay'}</span>{' '}
            <span className={styles.payAmount}>{amount}</span>
          </Button>
          <Button
            variant="secondary"
            onClick={() => finish.mutate({ payment, outcome: 'decline' })}
            disabled={busy}
          >
            Decline (test a failed payment)
          </Button>
        </>
      )}
    </div>
  );
}

function FinishError({ error, trackerUrl }: { error: Error; trackerUrl: string }) {
  // e.g. it was already paid in another tab.
  if (error instanceof ApiError && error.status === 409) {
    return (
      <p className={styles.error} role="alert">
        {error.serverMessage ?? 'This payment has already finished'}.{' '}
        <Link to={trackerUrl} className={styles.textLink}>
          View your orders
        </Link>
      </p>
    );
  }
  return (
    <p className={styles.error} role="alert">
      Couldn’t reach payments. You haven’t been charged; try again.
    </p>
  );
}
