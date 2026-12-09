import { z } from 'zod';

export const ORDER_STATUSES = [
  'PENDING_PAYMENT',
  'RECEIVED',
  'PREPARING',
  'READY',
  'COLLECTED',
  'CANCELLED',
] as const;

export const OrderStatusSchema = z.enum(ORDER_STATUSES);
export type OrderStatus = (typeof ORDER_STATUSES)[number];
