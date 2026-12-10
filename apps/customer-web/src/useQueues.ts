import { useQuery } from '@tanstack/react-query';
import { estimatedWaitMinutes } from '@stallcall/shared/wait';
import { fetchQueues, type Stall } from './api.ts';

const REFRESH_MS = 30_000;

// Every stall's queue, refreshed every 30 seconds. Until it arrives (or if
// order-service can't be reached), queues count as empty: the wait shown is
// then just the stall's prep time.
export function useQueues() {
  const queues = useQuery({
    queryKey: ['queues'],
    queryFn: fetchQueues,
    refetchInterval: REFRESH_MS,
  });
  const ordersInQueue = (stallId: string) => queues.data?.get(stallId) ?? 0;
  return {
    ordersInQueue,
    // The wait a customer is shown for a stall: see @stallcall/shared/wait.
    waitMinutes: (stall: Pick<Stall, 'id' | 'avgPrepMinutes'>) =>
      estimatedWaitMinutes(stall.avgPrepMinutes, ordersInQueue(stall.id)),
  };
}
