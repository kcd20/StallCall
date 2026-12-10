import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, StatusPill } from '@stallcall/ui';
import { Link, useLocation, useParams } from 'react-router';
import {
  ApiError,
  checkoutStreamUrl,
  fetchCheckout,
  fetchStalls,
  type Checkout,
  type Order,
  type Stall,
} from './api.ts';
import { BackLink } from './BackLink.tsx';
import { formatTime, isPastDeadline } from './deadline.ts';
import { Message } from './Message.tsx';
import { formatPrice } from './money.ts';
import { OfflineBanner } from './OfflineBanner.tsx';
import { checkoutPollInterval, isFinal, isSettled, refundText } from './order-progress.ts';
import { useLiveStream } from './useLiveStream.ts';
import { useNow } from './useNow.ts';
import styles from './CheckoutTracker.module.css';

// Follows every stall's order from one checkout, at /checkouts/:checkoutId.
// notification-service says when one of them changes; polling is the safety
// net. Both stop once every order is collected or cancelled.
export function CheckoutTracker() {
  const { checkoutId = '' } = useParams();
  const queryKey = ['checkout', checkoutId];
  // Set by the Pay screen: the payment went through just now.
  const justPaid = (useLocation().state as { justPaid?: boolean } | null)?.justPaid === true;
  // Ticks, so the Pay button goes away when the deadline passes.
  const now = useNow(15_000);

  // Listen for changes until every order is final. The latest checkout comes
  // from the query cache, since the query below needs `streaming` to pick its pace.
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const latest = queryClient.getQueryData<Checkout>(queryKey);
  const finished = latest?.orders.every((order) => isFinal(order.status)) ?? false;
  const streaming = useLiveStream(finished ? null : checkoutStreamUrl(checkoutId), {
    onChange: refresh,
    onReconnect: refresh,
  });

  const checkout = useQuery({
    queryKey,
    queryFn: () => fetchCheckout(checkoutId),
    refetchInterval: (query) => checkoutPollInterval(query.state.data?.orders, streaming),
  });
  // Stall names and numbers, usually cached from the stall list already.
  const stalls = useQuery({ queryKey: ['stalls'], queryFn: fetchStalls });

  if (checkout.isPending) {
    return (
      <p role="status" className={styles.loading}>
        Loading your orders…
      </p>
    );
  }

  if (!checkout.data) {
    const status = checkout.error instanceof ApiError ? checkout.error.status : null;
    if (status === 400 || status === 404) {
      return (
        <Message title="Orders not found">
          <p>Check the link, or ask the stalls.</p>
          <BackLink to="/" label="Back to stalls" />
        </Message>
      );
    }
    return (
      <Message title="Couldn’t load your orders" alert>
        <p>Your orders are safe. Check your connection and try again.</p>
        <Button
          variant="secondary"
          onClick={() => checkout.refetch()}
          disabled={checkout.isFetching}
        >
          {checkout.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Message>
    );
  }

  const { orders, totalCents, expiresAt, expiredAt } = checkout.data;
  const readyCount = orders.filter((order) => order.status === 'READY').length;
  const unpaid = orders.some((order) => order.status === 'PENDING_PAYMENT');
  // Not paid in time: cancelled already, or about to be. (Unless the customer
  // has just paid, just in time: then the orders are on their way.)
  const tooLate = expiredAt !== null || (unpaid && !justPaid && isPastDeadline(checkout.data, now));
  const findStall = (id: string) => stalls.data?.find((stall) => stall.id === id);

  return (
    <div className={styles.page}>
      {checkout.isError && (
        <OfflineBanner updatedAt={checkout.dataUpdatedAt} what="Your orders are" />
      )}

      <header className={styles.header}>
        <BackLink to="/" label="Close" icon="×" />
        <div>
          <h1>Your orders</h1>
          <p>
            {orders.length === 1 ? '1 stall' : `${orders.length} stalls`} · Total{' '}
            {formatPrice(totalCents)}
          </p>
        </div>
      </header>

      {tooLate && (
        <section className={styles.unpaid} aria-label="Payment">
          <p>
            <b>Not paid in time.</b> These orders weren’t paid for by {formatTime(expiresAt)}, so
            they won’t go to the stalls. You haven’t been charged.
          </p>
          <Link to="/" className={styles.payLink}>
            Order again
          </Link>
        </section>
      )}
      {!tooLate && unpaid && justPaid && (
        <p className={styles.summary} role="status">
          Payment received. Sending your orders to the stalls…
        </p>
      )}
      {!tooLate && unpaid && !justPaid && (
        <section className={styles.unpaid} aria-label="Payment">
          <p>
            <b>Not paid yet.</b> Pay by {formatTime(expiresAt)} and your orders go to the stalls.
          </p>
          <Link to={`/checkouts/${checkoutId}/pay`} className={styles.payLink}>
            <span>Pay</span> <span className={styles.payAmount}>{formatPrice(totalCents)}</span>
          </Link>
        </section>
      )}
      {!tooLate && !unpaid && (
        <p className={styles.summary} aria-live="polite">
          {readyCount > 0
            ? `${readyCount} of ${orders.length} ready to collect`
            : 'Collect each order at its stall when it’s ready.'}
        </p>
      )}

      <ul className={styles.orders}>
        {orders.map((order) => (
          <li key={order.id}>
            <StallOrderCard order={order} stall={findStall(order.stallId)} />
          </li>
        ))}
      </ul>

      {!orders.every(isSettled) && (
        <p className={styles.foot}>This page updates by itself. Keep it open.</p>
      )}
    </div>
  );
}

function StallOrderCard({ order, stall }: { order: Order; stall: Stall | undefined }) {
  const name = stall?.name ?? 'Stall';

  return (
    // A ticket stub, as in the design: the number to listen for on top, then a
    // dashed tear line, then what's in the order.
    <article
      className={styles.card}
      data-status={order.status}
      data-refund={order.refund?.status}
      aria-label={name}
    >
      <div className={styles.stub}>
        <div className={styles.cardTop}>
          <span className={styles.kicker}>Your number</span>
          <StatusPill status={order.status} />
        </div>
        <p className={styles.number}>{order.orderNumber}</p>
        <h2>
          {name}
          {stall && <span className={styles.meta}> · {stall.stallNumber}</span>}
        </h2>
      </div>

      {order.refund && (
        <p className={styles.refund} data-status={order.refund.status}>
          {refundText(order.refund)}
        </p>
      )}

      {order.status === 'READY' && (
        <p className={styles.ready}>Ready! Collect at {stall?.stallNumber ?? 'the stall'}</p>
      )}

      <ul className={styles.items}>
        {order.items.map((item) => (
          <li key={item.id}>
            {item.quantity}× {item.dishName}
          </li>
        ))}
      </ul>

      <div className={styles.cardBottom}>
        <span className={styles.total}>{formatPrice(order.totalCents)}</span>
        <Link to={`/orders/${order.id}`} className={styles.track}>
          Details <span aria-hidden="true">›</span>{' '}
          <span className={styles.srOnly}>for {name}</span>
        </Link>
      </div>
    </article>
  );
}
