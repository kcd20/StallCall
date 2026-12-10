import { z } from 'zod';

// menu-service's answers: GET /stalls and GET /stalls/:id.

export const StallSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  stallNumber: z.string().describe('e.g. "#01-23"'),
  hawkerCentre: z.string(),
  cuisine: z.string(),
  isOpen: z.boolean(),
  avgPrepMinutes: z.int().nonnegative(),
  imageUrl: z
    .string()
    .nullable()
    .describe('A photo of the stall front: a full URL, or a path on menu-service'),
  pausedUntil: z.iso
    .datetime()
    .nullable()
    .describe('UTC. Not taking new orders until then (the stall is too busy); null if not paused'),
});

export const DishSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  description: z.string(),
  priceCents: z.int().nonnegative().describe('SGD in integer cents: 450 means S$4.50'),
  isAvailable: z.boolean(),
  imageUrl: z
    .string()
    .nullable()
    .describe('A full URL, or a path on menu-service such as /images/dishes/laksa.svg'),
});

export const StallDetailSchema = StallSummarySchema.extend({
  dishes: z.array(DishSchema),
});

export const StallListSchema = z.object({
  stalls: z.array(StallSummarySchema),
});

export type StallSummary = z.infer<typeof StallSummarySchema>;
export type Dish = z.infer<typeof DishSchema>;
export type StallDetail = z.infer<typeof StallDetailSchema>;
