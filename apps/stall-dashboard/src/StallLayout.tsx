import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@stallcall/ui';
import { useEffect } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router';
import { ApiError, fetchStall, fetchStallOrders, stallStreamUrl } from './api.ts';
import { Message } from './Message.tsx';
import { LIVE_POLL_INTERVAL_MS, POLL_INTERVAL_MS } from './queue.ts';
import { formatClock } from './clock.ts';
import { forgetStallId } from './saved-stall.ts';
import type { StallContext } from './stall-context.ts';
import { useLiveStream } from './useLiveStream.ts';
import { useNow } from './useNow.ts';
import styles from './StallLayout.module.css';

// One stall's screen, at /stalls/:stallId: the header with its tabs (Orders,
// Menu, Settings), around whichever tab is open. The orders and their live
// stream live here, not in the Orders tab, so new orders keep arriving (and
// the Orders tab counts them) while the stall is on another tab.
export function StallLayout() {
  const { stallId = '' } = useParams();
  const stall = useQuery({ queryKey: ['stall', stallId], queryFn: () => fetchStall(stallId) });

  // notification-service nudges the screen whenever one of this stall's
  // orders changes; the orders are then fetched again.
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
  const newOrders = orders.data?.filter((order) => order.status === 'RECEIVED').length ?? 0;
  const base = `/stalls/${encodeURIComponent(stallId)}`;
  const context: StallContext = { stall: stall.data, orders, now, offline };

  return (
    <>
      <header className={styles.header}>
        <div className={styles.stall}>
          <h1>{stall.data.name}</h1>
          <p>
            {stall.data.stallNumber} · {stall.data.hawkerCentre}
          </p>
        </div>
        <nav className={styles.tabs} aria-label="Stall">
          <NavLink
            to={base}
            end
            className={styles.tab}
            aria-label={newOrders > 0 ? `Orders, ${newOrders} new` : undefined}
          >
            Orders
            {newOrders > 0 && (
              <span className={styles.tabCount} aria-hidden="true">
                {newOrders}
              </span>
            )}
          </NavLink>
          <NavLink to={`${base}/menu`} className={styles.tab}>
            Menu
          </NavLink>
          <NavLink to={`${base}/settings`} className={styles.tab}>
            Settings
          </NavLink>
        </nav>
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

      <Outlet context={context} />
    </>
  );
}

const CONNECTION_LABEL = { live: 'Live', connecting: 'Connecting…', offline: 'Offline' };
