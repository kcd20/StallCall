// How long a customer waits at a stall: its typical prep time, plus a minute
// for every order already in its queue (received or being prepared). One
// formula, so the customer app and the stall's tablet always show the same
// number. No dependencies: safe to import in the browser apps as
// '@stallcall/shared/wait'.

export const QUEUE_MINUTES_PER_ORDER = 1;

export function estimatedWaitMinutes(avgPrepMinutes: number, ordersInQueue: number): number {
  return avgPrepMinutes + ordersInQueue * QUEUE_MINUTES_PER_ORDER;
}

// A wait this long is shown as busy (amber).
export const BUSY_WAIT_MINUTES = 15;
