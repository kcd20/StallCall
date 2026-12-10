import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { OrderStatus } from '@stallcall/shared';
import { useState } from 'react';
import { canCancel, nextStep } from './actions.ts';
import { ApiError, updateOrderStatus, type Order } from './api.ts';
import styles from './CardActions.module.css';

interface CardActionsProps {
  order: Order;
  // Told when another device changed this order first. The card may jump to
  // another column at once, so the board, not the card, shows the message.
  onConflict: (order: Order) => void;
}

// The big next-step button on an order card, plus Cancel while allowed.
export function CardActions({ order, onConflict }: CardActionsProps) {
  const queryClient = useQueryClient();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const ordersKey = ['orders', order.stallId];

  const change = useMutation({
    mutationFn: (to: OrderStatus) => updateOrderStatus(order.id, to),
    onSuccess: (updated) => {
      // Move the card straight away, using the server's answer...
      queryClient.setQueryData<Order[]>(ordersKey, (orders) =>
        orders?.map((o) => (o.id === updated.id ? updated : o)),
      );
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 409) onConflict(order);
    },
    onSettled: () => {
      // ...then fetch the list again, to catch anything else that changed.
      // On a 409 this also shows what the other change was.
      void queryClient.invalidateQueries({ queryKey: ordersKey });
    },
  });

  const step = nextStep(order.status);
  const busy = change.isPending;
  const label = `order ${order.orderNumber}`;

  if (confirmingCancel) {
    return (
      <div className={styles.confirm} role="group" aria-label={`Cancel ${label}?`}>
        <span className={styles.confirmText}>
          Cancel {order.orderNumber}?
          {/* Only paid orders can be cancelled here, so it's always refunded. */}
          <small>{formatPrice(order.totalCents)} goes back to the customer.</small>
        </span>
        <button
          type="button"
          className={styles.danger}
          disabled={busy}
          onClick={() =>
            change.mutate('CANCELLED', { onSettled: () => setConfirmingCancel(false) })
          }
        >
          {busy ? 'Cancelling…' : 'Yes, cancel'}
        </button>
        <button
          type="button"
          className={styles.keep}
          disabled={busy}
          onClick={() => setConfirmingCancel(false)}
        >
          Keep
        </button>
      </div>
    );
  }

  return (
    <>
      {change.isError && !isConflict(change.error) && (
        <p className={styles.error} role="alert">
          {errorMessage(change.error)}
        </p>
      )}
      <div className={styles.actions}>
        {step && (
          <button
            type="button"
            className={styles.next}
            data-to={step.to}
            disabled={busy}
            onClick={() => change.mutate(step.to)}
          >
            {busy ? step.busyLabel : step.label} <span className={styles.srOnly}>{label}</span>
          </button>
        )}
        {canCancel(order.status) && (
          <button
            type="button"
            className={styles.cancel}
            disabled={busy}
            onClick={() => setConfirmingCancel(true)}
          >
            Cancel <span className={styles.srOnly}>{label}</span>
          </button>
        )}
      </div>
    </>
  );
}

function isConflict(error: Error): boolean {
  return error instanceof ApiError && error.status === 409;
}

function errorMessage(error: Error): string {
  if (error instanceof ApiError && error.status === 404) {
    return 'This order no longer exists.';
  }
  return 'Couldn’t save. Check the connection and try again.';
}

// "S$14.00" from 1400 (SGD, integer cents).
function formatPrice(cents: number): string {
  return `S$${(cents / 100).toFixed(2)}`;
}
