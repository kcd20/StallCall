import { useEffect, useState } from 'react';
import type { Order } from './api.ts';
import { OrderColumns } from './OrderColumns.tsx';
import { useStall } from './stall-context.ts';
import styles from './Board.module.css';

// The Orders tab: the live orders board (screen T1 of the design). The orders
// themselves are loaded, and kept live, by StallLayout.
export function Board() {
  const { orders, now, offline } = useStall();

  // "A002 was just updated on another device", shown for a few seconds.
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const onConflict = (order: Order) =>
    setNotice(`${order.orderNumber} was just updated on another device.`);

  return (
    <>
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
