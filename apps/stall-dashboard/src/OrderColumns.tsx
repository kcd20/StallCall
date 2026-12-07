import type { Order } from './api.ts';
import { CardActions } from './CardActions.tsx';
import styles from './OrderColumns.module.css';
import {
  formatMinutes,
  LATE_AFTER_MINUTES,
  minutesSince,
  toColumns,
  type ColumnId,
} from './queue.ts';

const COLUMNS: { id: ColumnId; title: string; empty: string; since: string }[] = [
  { id: 'new', title: 'New', empty: 'No orders yet', since: 'waiting' },
  { id: 'preparing', title: 'Preparing', empty: 'Nothing cooking', since: 'cooking' },
  { id: 'ready', title: 'Ready', empty: 'Nothing to collect', since: 'since ready' },
];

interface OrderColumnsProps {
  orders: readonly Order[];
  now: number;
  stale: boolean; // updates stopped arriving: what's shown may be out of date
  onConflict: (order: Order) => void; // another device changed an order first
}

// The New / Preparing / Ready columns of the live board (screen T1).
export function OrderColumns({ orders, now, stale, onConflict }: OrderColumnsProps) {
  const columns = toColumns(orders);

  return (
    <div className={styles.columns} data-stale={stale}>
      {COLUMNS.map((column) => {
        const list = columns[column.id];
        return (
          <section
            key={column.id}
            className={styles.column}
            data-column={column.id}
            aria-labelledby={`column-${column.id}`}
          >
            <header className={styles.columnHeader}>
              <span className={styles.dot} aria-hidden="true" />
              <h2 id={`column-${column.id}`}>{column.title}</h2>
              <span className={styles.count}>{list.length}</span>
            </header>

            {list.length === 0 ? (
              <p className={styles.empty}>{column.empty}</p>
            ) : (
              <ul className={styles.cards}>
                {list.map((order) => (
                  <li key={order.id}>
                    <OrderCard
                      order={order}
                      isNew={column.id === 'new'}
                      minutes={minutesSince(order.updatedAt, now)}
                      since={column.since}
                      onConflict={onConflict}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

interface OrderCardProps {
  order: Order;
  isNew: boolean;
  minutes: number; // in its current column
  since: string; // "waiting", "cooking" or "since ready"
  onConflict: (order: Order) => void;
}

function OrderCard({ order, isNew, minutes, since, onConflict }: OrderCardProps) {
  // Ready orders are waiting on the customer, not the kitchen: never "late".
  const late = since !== 'since ready' && minutes >= LATE_AFTER_MINUTES;

  return (
    <article className={styles.card} data-new={isNew} aria-label={`Order ${order.orderNumber}`}>
      <div className={styles.cardTop}>
        <span className={styles.number}>{order.orderNumber}</span>
        <div className={styles.who}>
          {isNew && <span className={styles.newTag}>NEW</span>}
          {order.status === 'PENDING_PAYMENT' && (
            <span className={styles.unpaid}>Awaiting payment</span>
          )}
          <span className={styles.name}>{order.customerName}</span>
        </div>
        <div className={styles.age} data-late={late}>
          <span className={styles.ageValue}>{formatMinutes(minutes)}</span>
          <span className={styles.ageLabel}>{late ? 'late' : since}</span>
        </div>
      </div>

      <ul className={styles.items}>
        {order.items.map((item) => (
          <li key={item.id}>
            <span className={styles.quantity}>{item.quantity}×</span>
            <span>
              <span className={styles.dish}>{item.dishName}</span>
              {item.notes && <span className={styles.notes}>{item.notes}</span>}
            </span>
          </li>
        ))}
      </ul>

      <CardActions order={order} onConflict={onConflict} />
    </article>
  );
}
