import { useQueries } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, fetchCheckout, type Checkout } from './api.ts';
import { formatTime, isPastDeadline } from './deadline.ts';
import { isFinal } from './order-progress.ts';
import { forgetCheckout, recentCheckouts } from './recent-checkouts.ts';
import { useNow } from './useNow.ts';
import styles from './RecentOrders.module.css';

// What a checkout still needs from the customer, in a few words; null when
// nothing (all collected or cancelled, or not paid in time).
export function checkoutSummary(checkout: Checkout, now: number): string | null {
  const statuses = checkout.orders.map((order) => order.status);
  if (statuses.every(isFinal)) return null;
  if (statuses.includes('PENDING_PAYMENT')) {
    if (isPastDeadline(checkout, now)) return null;
    return `Not paid yet · Pay by ${formatTime(checkout.expiresAt)}`;
  }
  const ready = statuses.filter((status) => status === 'READY').length;
  if (ready === 0) {
    // Paid, but no stall has started cooking yet.
    return statuses.includes('PREPARING') ? 'Being prepared' : 'Sent to the stall';
  }
  return ready === statuses.length ? 'Ready to collect' : `${ready} of ${statuses.length} ready`;
}

// "Your orders" at the top of the stall list: the checkouts placed on this
// device that still need the customer, each linking back to its tracker. So
// closing the app doesn't lose an order.
export function RecentOrders() {
  // Read once when the list opens; placing an order navigates away anyway.
  const [remembered] = useState(() => recentCheckouts());
  const now = useNow(30_000);
  const results = useQueries({
    queries: remembered.map(({ id }) => ({
      queryKey: ['checkout', id],
      queryFn: () => fetchCheckout(id),
      refetchInterval: 30_000,
    })),
  });

  // order-service doesn't know it (e.g. the database was reset): stop asking.
  const unknown = results
    .map((result, i) =>
      result.error instanceof ApiError && result.error.status === 404 ? remembered[i]!.id : null,
    )
    .filter((id): id is string => id !== null)
    .join(',');
  useEffect(() => {
    if (unknown) unknown.split(',').forEach(forgetCheckout);
  }, [unknown]);

  const active = results
    .map((result) => result.data)
    .filter((checkout): checkout is Checkout => checkout !== undefined)
    .map((checkout) => ({ checkout, summary: checkoutSummary(checkout, now) }))
    .filter((entry): entry is { checkout: Checkout; summary: string } => entry.summary !== null);

  if (active.length === 0) return null;

  return (
    <section className={styles.recent} aria-labelledby="recent-orders">
      <h2 id="recent-orders">Your orders</h2>
      <ul>
        {active.map(({ checkout, summary }) => (
          <li key={checkout.id}>
            <Link to={`/checkouts/${checkout.id}`} className={styles.link}>
              <span className={styles.numbers}>
                {checkout.orders.map((order) => order.orderNumber).join(' · ')}
              </span>
              <span className={styles.summary}>{summary}</span>
              <span aria-hidden="true" className={styles.chevron}>
                ›
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
