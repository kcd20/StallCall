import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@stallcall/ui';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, fetchStall, fetchStallOrders, stallStreamUrl, type Order } from './api.ts';
import { Message } from './Message.tsx';
import { OrderColumns } from './OrderColumns.tsx';
import { LIVE_POLL_INTERVAL_MS, POLL_INTERVAL_MS } from './queue.ts';
import { forgetStallId } from './saved-stall.ts';
import { useLiveStream } from './useLiveStream.ts';
import { useNow } from './useNow.ts';
import styles from './Board.module.css';

// One stall's live orders board, at /stalls/:stallId (screen T1 of the design).
export function Board() {
  const { stallId = '' } = useParams();
  const stall = useQuery({ queryKey: ['stall', stallId], queryFn: () => fetchStall(stallId) });

  // notification-service nudges the board whenever one of this stall's orders
  // changes; the board then fetches the orders again.
  const queryClient = useQueryClient();
  const refreshOrders = () => queryClient.invalidateQueries({ queryKey: ['orders', stallId] });
  const streaming = useLiveStream(stallStreamUrl(stallId), {
    onChange: refreshOrders,
    onReconnect: refreshOrders,
  });

  const orders = useQuery({
    queryKey: ['orders', stallId],
    queryFn: () => fetchStallOrders(stallId),
    // Polling is the safety net: rare while the stream is up, frequent while
    // it is down, so new orders still appear either way.
    refetchInterval: streaming ? LIVE_POLL_INTERVAL_MS : POLL_INTERVAL_MS,
  });
  const now = useNow(30_000);

  // "A002 was just updated on another device", shown for a few seconds.
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const onConflict = (order: Order) =>
    setNotice(`${order.orderNumber} was just updated on another device.`);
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
  // Live: changes appear instantly. Connecting: orders are up to date but
  // arrive by polling (a few seconds late) until the stream is back.
  const connection = offline ? 'offline' : streaming ? 'live' : 'connecting';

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
          <span className={styles.live} data-state={connection}>
            <span className={styles.liveDot} aria-hidden="true" />
            {CONNECTION_LABEL[connection]}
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

      {/* Always in the page, so screen readers announce each new notice. */}
      <p className={styles.notice} role="status" data-visible={notice !== null}>
        {notice}
      </p>

      {orders.data ? (
        <OrderColumns orders={orders.data} now={now} stale={offline} onConflict={onConflict} />
      ) : orders.isPending ? (
        <p role="status" className={styles.loading}>
          Loading orders…
        </p>
      ) : null}
    </>
  );
}

const NOTICE_MS = 6000;

const CONNECTION_LABEL = { live: 'Live', connecting: 'Connecting…', offline: 'Offline' };

// e.g. "12:18", in the tablet's own time zone.
function formatClock(timestamp: number): string {
  return new Date(timestamp).toLocaleTimeString('en-SG', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}
