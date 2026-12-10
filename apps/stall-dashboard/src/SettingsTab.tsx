import { useMutation, useQueryClient } from '@tanstack/react-query';
import { estimatedWaitMinutes } from '@stallcall/shared/wait';
import { updateStall, type StallChanges, type StallDetail } from './api.ts';
import { formatClock } from './clock.ts';
import { useStall } from './stall-context.ts';
import styles from './SettingsTab.module.css';

// Pausing new orders: the choices offered, in minutes.
const PAUSES = [15, 30] as const;
const MIN_PREP = 1;
const MAX_PREP = 120;

// The Settings tab (screen T3 of the design): open or close the stall, pause
// new orders when too busy, and the typical prep time customers are shown.
export function SettingsTab() {
  const { stall, now, orders } = useStall();
  // The orders waiting for the stall, as order-service counts them for
  // customers (the board loads the same few hours of orders).
  const inQueue =
    orders.data?.filter((order) => order.status === 'RECEIVED' || order.status === 'PREPARING')
      .length ?? 0;
  const customersSee = estimatedWaitMinutes(stall.avgPrepMinutes, inQueue);
  const queryClient = useQueryClient();
  const update = useMutation({
    mutationFn: (changes: StallChanges) => updateStall(stall.id, changes),
    // Show the server's answer at once (the dishes are unchanged).
    onSuccess: (updated) =>
      queryClient.setQueryData<StallDetail>(['stall', stall.id], (old) =>
        old ? { ...old, ...updated } : old,
      ),
  });
  const busy = update.isPending;
  const pausedUntil =
    stall.pausedUntil && Date.parse(stall.pausedUntil) > now ? stall.pausedUntil : null;

  return (
    <div className={styles.settings}>
      {update.isError && (
        <p className={styles.error} role="alert">
          Couldn’t save that. Check the connection and try again.
        </p>
      )}

      <section className={styles.card} aria-labelledby="stall-status">
        <h2 id="stall-status" className={styles.kicker}>
          Stall status
        </h2>
        <p className={styles.state} data-open={stall.isOpen}>
          <span className={styles.dot} aria-hidden="true" />
          {stall.isOpen ? 'Open' : 'Closed'}
        </p>
        <p className={styles.help}>
          {stall.isOpen
            ? 'Customers can see your stall and order.'
            : 'Customers see “Closed” and can’t order. Orders in progress still show.'}
        </p>
        <button
          type="button"
          className={styles.primary}
          data-action={stall.isOpen ? 'close' : 'open'}
          disabled={busy}
          onClick={() => update.mutate({ isOpen: !stall.isOpen })}
        >
          {stall.isOpen ? 'Close stall' : 'Open stall'}
        </button>

        <h3 className={styles.kicker}>Too busy? Pause new orders</h3>
        {pausedUntil ? (
          <div className={styles.paused}>
            <p>
              <strong>Paused till {formatClock(Date.parse(pausedUntil))}.</strong> Customers can
              look, but can’t order.
            </p>
            <button
              type="button"
              className={styles.option}
              disabled={busy}
              onClick={() => update.mutate({ pauseMinutes: 0 })}
            >
              Take orders again
            </button>
          </div>
        ) : (
          <div className={styles.options}>
            {PAUSES.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className={styles.option}
                disabled={busy || !stall.isOpen}
                onClick={() => update.mutate({ pauseMinutes: minutes })}
              >
                {minutes} min
              </button>
            ))}
          </div>
        )}
      </section>

      <section className={styles.card} aria-labelledby="prep-time">
        <h2 id="prep-time" className={styles.kicker}>
          Typical prep time
        </h2>
        <div className={styles.stepper}>
          <button
            type="button"
            aria-label="One minute less"
            disabled={busy || stall.avgPrepMinutes <= MIN_PREP}
            onClick={() => update.mutate({ avgPrepMinutes: stall.avgPrepMinutes - 1 })}
          >
            <span aria-hidden="true">−</span>
          </button>
          <p aria-live="polite">
            <span className={styles.minutes}>{stall.avgPrepMinutes}</span> min
          </p>
          <button
            type="button"
            aria-label="One minute more"
            disabled={busy || stall.avgPrepMinutes >= MAX_PREP}
            onClick={() => update.mutate({ avgPrepMinutes: stall.avgPrepMinutes + 1 })}
          >
            <span aria-hidden="true">+</span>
          </button>
        </div>
        <p className={styles.help}>
          Per order, from Start to Ready. We add about 1 min for every order already in your queue.
        </p>
        <p className={styles.customers}>
          Customers see now <span>~{customersSee} min</span>
        </p>
      </section>
    </div>
  );
}
