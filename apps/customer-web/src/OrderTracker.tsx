import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { OrderStatus } from '@stallcall/shared';
import { estimatedWaitMinutes } from '@stallcall/shared/wait';
import { Button, StatusPill } from '@stallcall/ui';
import { Link, useParams } from 'react-router';
import {
  ApiError,
  fetchCheckout,
  fetchOrder,
  fetchOrdersAhead,
  fetchStall,
  orderStreamUrl,
  type Order,
  type StallDetail,
} from './api.ts';
import { BackLink } from './BackLink.tsx';
import { Message } from './Message.tsx';
import { OfflineBanner } from './OfflineBanner.tsx';
import { formatPrice } from './money.ts';
import {
  isFinal,
  isSettled,
  pollInterval,
  refundText,
  STEPS,
  stepState,
  type Step,
} from './order-progress.ts';
import { useLiveStream } from './useLiveStream.ts';
import styles from './OrderTracker.module.css';

// Follows one order at /orders/:orderId (screens C5a–C5c of the design).
// notification-service says when it changes; polling is the safety net. Both
// stop once the order is collected or cancelled.
export function OrderTracker() {
  const { orderId = '' } = useParams();
  const queryKey = ['order', orderId];

  // Listen for changes until the order is final. The latest order comes from
  // the query cache, since the query below needs `streaming` to pick its pace.
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey });
  const latest = queryClient.getQueryData<Order>(queryKey);
  const finished = latest ? isFinal(latest.status) : false;
  const streaming = useLiveStream(finished ? null : orderStreamUrl(orderId), {
    onChange: refresh,
    onReconnect: refresh,
  });

  const order = useQuery({
    queryKey,
    queryFn: () => fetchOrder(orderId),
    refetchInterval: (query) => pollInterval(query.state.data, streaming),
  });
  const stallId = order.data?.stallId;
  const stall = useQuery({
    queryKey: ['stall', stallId],
    queryFn: () => fetchStall(stallId!),
    enabled: stallId !== undefined, // wait until we know which stall
  });
  // While it waits to be started: how many of the stall's orders are ahead.
  const waiting = order.data?.status === 'RECEIVED';
  const ahead = useQuery({
    queryKey: ['orders-ahead', orderId],
    queryFn: () => fetchOrdersAhead(orderId),
    enabled: waiting,
    refetchInterval: waiting ? 15_000 : false,
  });
  // For a cancelled order: was it the stall, or was it not paid in time?
  const checkoutId = order.data?.checkoutId;
  const checkout = useQuery({
    queryKey: ['checkout', checkoutId],
    queryFn: () => fetchCheckout(checkoutId!),
    enabled: order.data?.status === 'CANCELLED' && !!checkoutId,
  });

  if (order.isPending) {
    return (
      <p role="status" className={styles.loading}>
        Loading your order…
      </p>
    );
  }

  // An error with no data yet: the very first request failed.
  if (!order.data) {
    const status = order.error instanceof ApiError ? order.error.status : null;
    if (status === 400 || status === 404) {
      return (
        <Message title="Order not found">
          <p>Check the link, or ask the stall.</p>
          <BackLink to="/" label="Back to stalls" />
        </Message>
      );
    }
    return (
      <Message title="Couldn’t load your order" alert>
        <p>Your order is safe. Check your connection and try again.</p>
        <Button variant="secondary" onClick={() => order.refetch()} disabled={order.isFetching}>
          {order.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Message>
    );
  }

  // An error after data arrived: a later poll failed, so what we show may be
  // out of date. Polling carries on and clears this once a request succeeds.
  const offline = order.isError;

  return (
    <Tracker
      order={order.data}
      stall={stall.data}
      expired={!!checkout.data?.expiredAt}
      ordersAhead={waiting ? ahead.data : undefined}
      offline={offline}
      updatedAt={order.dataUpdatedAt}
    />
  );
}

interface TrackerProps {
  order: Order;
  stall: StallDetail | undefined; // still loading, or menu-service is down
  expired: boolean; // cancelled because nobody paid in time
  ordersAhead: number | undefined; // while waiting to be started, once known
  offline: boolean;
  updatedAt: number; // when `order` last came back from the server
}

function Tracker({ order, stall, expired, ordersAhead, offline, updatedAt }: TrackerProps) {
  const headline = expired
    ? {
        eyebrow: 'This order was',
        big: 'Not paid in time',
        // A payment that came through after the deadline goes back.
        sub: order.refund
          ? 'It was cancelled, and your payment, which came too late, is going back to you.'
          : 'It was cancelled, and you haven’t been charged.',
      }
    : describe(order.status, stall, ordersAhead);

  return (
    <div className={styles.tracker}>
      {offline && <OfflineBanner updatedAt={updatedAt} what="Your order is" />}

      <header className={styles.header}>
        <BackLink to="/" label="Close" icon="×" />
        {stall && (
          <div>
            <p className={styles.stallName}>{stall.name}</p>
            <p className={styles.centre}>{stall.hawkerCentre}</p>
          </div>
        )}
      </header>

      {/* A ticket stub, as in the design; a big green "Ready!" card once it's ready. */}
      <section
        className={`${styles.card} ${styles.status}`}
        data-status={expired ? 'EXPIRED' : order.status}
        data-offline={offline}
        aria-label="Order status"
      >
        <div className={styles.stub}>
          <div className={styles.cardTop}>
            <span className={styles.kicker}>Your number</span>
            {/* Read out each time the status changes. */}
            <span aria-live="polite">
              <StatusPill status={order.status} />
            </span>
          </div>
          <b className={styles.number}>{order.orderNumber}</b>
        </div>
        <span className={styles.eyebrow}>{headline.eyebrow}</span>
        <span className={styles.big}>{headline.big}</span>
        <span className={styles.sub}>{headline.sub}</span>
        {order.refund && (
          <p className={styles.refund} data-status={order.refund.status}>
            {refundText(order.refund)}
          </p>
        )}
        {order.status === 'PENDING_PAYMENT' && order.checkoutId && (
          <Link to={`/checkouts/${order.checkoutId}/pay`} className={styles.payLink}>
            Pay now
          </Link>
        )}
      </section>

      {order.status !== 'CANCELLED' && (
        <ol className={`${styles.card} ${styles.steps}`} aria-label="Progress">
          {STEPS.map((step) => {
            const state = stepState(order.status as Exclude<OrderStatus, 'CANCELLED'>, step);
            return (
              <li key={step} className={styles.step} data-state={state} data-step={step}>
                <span className={styles.mark} aria-hidden="true">
                  {state === 'done' ? '✓' : ''}
                </span>
                <span className={styles.stepName}>
                  {STEP_NAMES[step]}
                  <span className={styles.srOnly}>
                    {state === 'done' ? ' (done)' : state === 'now' ? ' (now)' : ''}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      <section className={styles.card} aria-label="Your items">
        <p className={styles.forName}>For {order.customerName}</p>
        <ul className={styles.items}>
          {order.items.map((item) => (
            <li key={item.id}>
              <span>
                {item.quantity}× {item.dishName}
              </span>
              <span>{formatPrice(item.unitPriceCents * item.quantity)}</span>
            </li>
          ))}
        </ul>
        <p className={styles.total}>
          <span>Total</span>
          <span>{formatPrice(order.totalCents)}</span>
        </p>
      </section>

      {!isSettled(order) && (
        <p className={styles.foot}>This page updates by itself. Keep it open.</p>
      )}
    </div>
  );
}

const STEP_NAMES: Record<Step, string> = {
  RECEIVED: 'Received',
  PREPARING: 'Preparing',
  READY: 'Ready',
};

// The three lines of the big status card for each status.
function describe(
  status: OrderStatus,
  stall: StallDetail | undefined,
  ordersAhead: number | undefined,
) {
  // Waiting to be started: the queue ahead adds to the wait, as on the menu.
  const minutes = stall && estimatedWaitMinutes(stall.avgPrepMinutes, ordersAhead ?? 0);
  const eta = minutes ? `${minutes} min` : 'Soon';
  const queueLine =
    ordersAhead && stall
      ? `${ordersAhead} ${ordersAhead === 1 ? 'order' : 'orders'} ahead of you at ${stall.name}.`
      : 'The stall has your order.';
  switch (status) {
    case 'PENDING_PAYMENT':
      return {
        eyebrow: 'Your order is',
        big: 'Not paid yet',
        sub: 'The stall gets your order once you pay.',
      };
    case 'RECEIVED':
      return { eyebrow: 'Usually ready in about', big: eta, sub: queueLine };
    case 'PREPARING': {
      // Being cooked: no queue ahead any more, just the prep time.
      const cooking = stall ? `${stall.avgPrepMinutes} min` : 'Soon';
      return {
        eyebrow: 'Usually ready in about',
        big: cooking,
        sub: 'Your food is being cooked now.',
      };
    }
    case 'READY':
      return {
        eyebrow: 'Ready! Collect at',
        big: stall?.stallNumber ?? 'the stall',
        sub: 'Show your order number at the counter.',
      };
    case 'COLLECTED':
      return { eyebrow: 'All done', big: 'Enjoy!', sub: 'Thanks for ordering with StallCall.' };
    case 'CANCELLED':
      return {
        eyebrow: 'This order was',
        big: 'Cancelled',
        sub: 'Ask the stall if you weren’t expecting this.',
      };
  }
}
