import type { UseQueryResult } from '@tanstack/react-query';
import { useOutletContext } from 'react-router';
import type { Order, StallDetail } from './api.ts';

// What every tab of a stall's screen gets from StallLayout.
export interface StallContext {
  stall: StallDetail;
  orders: UseQueryResult<Order[]>;
  now: number;
  // A refresh of the orders failed: what's shown may be out of date.
  offline: boolean;
}

// For the tabs: the stall, its orders and the time, from StallLayout.
export function useStall(): StallContext {
  return useOutletContext<StallContext>();
}
