import { useQuery } from '@tanstack/react-query';
import { Button } from '@stallcall/ui';
import { useEffect } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, fetchStall, fetchStallOrders } from './api.ts';
import { Message } from './Message.tsx';
import { OrderColumns } from './OrderColumns.tsx';
import { POLL_INTERVAL_MS } from './queue.ts';
import { forgetStallId } from './saved-stall.ts';
import { useNow } from './useNow.ts';
import styles from './Board.module.css';

// One stall's live orders board, at /stalls/:stallId (screen T1 of the design).
export function Board() {
  const { stallId = '' } = useParams();
  const stall = useQuery({ queryKey: ['stall', stallId], queryFn: () => fetchStall(stallId) });
  // Asked again every few seconds, so new orders appear on their own.
  const orders = useQuery({
    queryKey: ['orders', stallId],
    queryFn: () => fetchStallOrders(stallId),
    refetchInterval: POLL_INTERVAL_MS,
  });
  const now = useNow(30_000);
  const errorStatus = stall.error instanceof ApiError ? stall.error.status : null;
  const notFound = errorStatus === 400 || errorStatus === 404;

  // The remembered stall no longer exists (e.g. the menu was re-seeded):
  // forget it, so the tablet asks again instead of landing here each time.
  useEffect(() => {
    if (notFound) forgetStallId();
  }, [notFound]);

  if (stall.isPending) {
    return (
      <p role="status" className={styles.loading}>
        Loading…
      </p>
    );
  }

  if (stall.isError) {
    if (notFound) {
      return (
        <Message title="Stall not found">
          <p>It may have been removed. Choose this tablet’s stall again.</p>
          <Link to="/choose" className={styles.switch}>
            Choose stall
          </Link>
        </Message>
      );
    }
    return (
      <Message title="Couldn’t load the stall" alert>
        <p>Check the connection and try again.</p>
        <Button variant="secondary" onClick={() => stall.refetch()} disabled={stall.isFetching}>
          {stall.isFetching ? 'Retrying…' : 'Retry'}
        </Button>
      </Message>
    );
  }

  // A failed refresh after orders have arrived: keep showing the last known
  // orders, but say they may be out of date. Polling carries on.
  const offline = orders.isError;

  return (
    <>
      <header className={styles.header}>
        <div className={styles.stall}>
          <h1>{stall.data.name}</h1>
          <p>
            {stall.data.stallNumber} · {stall.data.hawkerCentre}
          </p>
        </div>
        <div className={styles.status}>
          <span className={styles.live} data-offline={offline}>
            <span className={styles.liveDot} aria-hidden="true" />
            {offline ? 'Offline' : 'Live'}
          </span>
          <span className={styles.clock}>{formatClock(now)}</span>
          <Link to="/choose" className={styles.switch}>
            Switch stall
          </Link>
        </div>
      </header>

      {offline && (
        <div className={styles.banner} role="alert">
          <strong>Connection lost. Reconnecting…</strong>
          <span>New orders may be delayed. Keep this screen open.</span>
        </div>
      )}

      {orders.data ? (
        <OrderColumns orders={orders.data} now={now} stale={offline} />
      ) : orders.isPending ? (
        <p role="status" className={styles.loading}>
          Loading orders…
        </p>
      ) : null}
    </>
  );
}

// e.g. "12:18", in the tablet's own time zone.
function formatClock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('en-SG', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
