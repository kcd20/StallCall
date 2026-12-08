import type { OrderStatus, OrderStatusChanged } from '@stallcall/shared';

// What a watching browser is told. Only a nudge: the app then fetches the
// order(s) from order-service, which stays the source of truth.
export interface OrderChange {
  orderId: string;
  stallId: string;
  checkoutId: string | null;
  status: OrderStatus;
}

// What a browser can watch: a stall's board, one checkout, or one order.
export type Topic = `stall:${string}` | `checkout:${string}` | `order:${string}`;

type Listener = (change: OrderChange) => void;

// Keeps track of who is watching what, in this process's memory. Each running
// copy of notification-service gets every event (see consumer.ts), so each
// can tell its own connected browsers.
export function createLiveUpdates() {
  const listeners = new Map<Topic, Set<Listener>>();

  return {
    // Calls `listener` for every change on `topic`. Returns the unsubscribe.
    subscribe(topic: Topic, listener: Listener): () => void {
      let set = listeners.get(topic);
      if (!set) listeners.set(topic, (set = new Set()));
      set.add(listener);

      // Safe to call more than once.
      return () => {
        set.delete(listener);
        if (set.size === 0 && listeners.get(topic) === set) listeners.delete(topic);
      };
    },

    // Tells everyone watching the order's stall, checkout or the order itself.
    publish(event: OrderStatusChanged): void {
      const change: OrderChange = {
        orderId: event.orderId,
        stallId: event.stallId,
        checkoutId: event.checkoutId,
        status: event.newStatus,
      };
      const topics: Topic[] = [`stall:${event.stallId}`, `order:${event.orderId}`];
      if (event.checkoutId) topics.push(`checkout:${event.checkoutId}`);

      for (const topic of topics) {
        for (const listener of listeners.get(topic) ?? []) listener(change);
      }
    },

    // Number of open subscriptions, for the health check and tests.
    get watcherCount(): number {
      let count = 0;
      for (const set of listeners.values()) count += set.size;
      return count;
    },
  };
}

export type LiveUpdates = ReturnType<typeof createLiveUpdates>;
