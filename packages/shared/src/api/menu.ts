import { z } from 'zod';

// menu-service's answers: GET /stalls and GET /stalls/:id.

// The stall list previews this many dishes, so a stall features at most this many.
export const MAX_FEATURED_DISHES = 3;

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
  isFeatured: z
    .boolean()
    .describe(`Picked by the stall to show first on the stall list (up to ${MAX_FEATURED_DISHES})`),
});

export const StallDetailSchema = StallSummarySchema.extend({
  dishes: z.array(DishSchema),
});

// A taste of a stall's menu for the stall list, so it needn't fetch every menu.
export const StallListItemSchema = StallSummarySchema.extend({
  previewDishes: z
    .array(DishSchema.pick({ name: true, imageUrl: true }))
    .max(MAX_FEATURED_DISHES)
    .describe(
      `Up to ${MAX_FEATURED_DISHES} dishes that can be ordered now: featured first, then by name`,
    ),
  fromPriceCents: z
    .int()
    .nonnegative()
    .nullable()
    .describe('The cheapest dish that can be ordered now; null if none can'),
});

export const StallListSchema = z.object({
  stalls: z.array(StallListItemSchema),
});

export type StallSummary = z.infer<typeof StallSummarySchema>;
export type StallListItem = z.infer<typeof StallListItemSchema>;
export type Dish = z.infer<typeof DishSchema>;
export type StallDetail = z.infer<typeof StallDetailSchema>;
