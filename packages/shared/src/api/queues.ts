import { z } from 'zod';

// order-service's answers about stalls' queues: the orders received or being
// prepared, i.e. waiting for the stall (see estimatedWaitMinutes in
// @stallcall/shared/wait).

// GET /queues: every stall with a queue; a stall left out has none.
export const QueueListSchema = z.object({
  queues: z.array(
    z.object({
      stallId: z.uuid(),
      ordersInQueue: z.int().positive(),
    }),
  ),
});

// GET /orders/:id/queue: how many of the stall's orders are ahead of this one.
export const OrderQueueSchema = z.object({
  ordersAhead: z.int().nonnegative(),
});

export type QueueList = z.infer<typeof QueueListSchema>;
export type OrderQueue = z.infer<typeof OrderQueueSchema>;
