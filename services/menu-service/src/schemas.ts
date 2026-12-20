import { z } from 'zod';

// Each schema is used three ways: Fastify validates requests and responses
// with it, Swagger turns it into API docs, and z.infer turns it into a
// TypeScript type. One definition, so the three can never disagree.
//
// What the apps read (stalls, dishes) is the shared contract in
// @stallcall/shared, so the apps' types come from the same definition. Only
// this service's own request shapes are defined here.
export {
  DishSchema,
  ErrorSchema,
  HealthSchema,
  MAX_FEATURED_DISHES,
  StallDetailSchema,
  StallListItemSchema,
  StallListSchema,
  StallSummarySchema,
  type Dish,
  type StallDetail,
  type StallListItem,
  type StallSummary,
} from '@stallcall/shared';

export const StallParamsSchema = z.object({
  id: z.uuid().describe('Stall id'),
});

export const DishParamsSchema = z.object({
  id: z.uuid().describe('Dish id'),
});

// Request bodies. Shared field rules first, so create and update agree.
const priceCents = z
  .int()
  .positive()
  .max(100_000)
  .describe('SGD in integer cents: 450 means S$4.50');

// A PATCH body may contain any subset of fields, but not none: an empty body
// is almost always a client bug (e.g. a misspelt field name, which Zod drops).
const atLeastOneField = (body: object) => Object.values(body).some((v) => v !== undefined);

// What a stall changes from its tablet. No admin key needed (see app.ts).
export const UpdateStallBodySchema = z
  .object({
    isOpen: z.boolean().optional(),
    avgPrepMinutes: z.int().min(1).max(120).optional(),
    pauseMinutes: z
      .int()
      .min(0)
      .max(120)
      .optional()
      .describe('Stop new orders for this many minutes from now; 0 takes them again'),
  })
  .refine(atLeastOneField, {
    message: 'Provide isOpen, avgPrepMinutes and/or pauseMinutes',
  });

// Sold out or back on: also from the stall's tablet, no admin key needed.
export const UpdateDishAvailabilityBodySchema = z.object({
  isAvailable: z.boolean(),
});

// Featured on the stall list or not: also from the stall's tablet, no admin key needed.
export const UpdateDishFeaturedBodySchema = z.object({
  isFeatured: z.boolean(),
});

// The stall's photo on the stall list: one of its dishes with a photo, or none.
export const SetStallPhotoBodySchema = z.object({
  dishId: z.uuid().nullable().describe('A dish of this stall that has a photo; null for none'),
});

// One place earlier or later on the menu: also from the stall's tablet.
export const MoveDishBodySchema = z.object({
  direction: z.enum(['up', 'down']).describe('up: one place earlier; down: one place later'),
});

export const CreateDishBodySchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
  priceCents,
  isAvailable: z.boolean().default(true),
  // Not isFeatured: a new dish starts unfeatured, and only PATCH
  // /dishes/:id/featured, which keeps to the limit, features it.
  imageUrl: z.url().nullable().default(null),
});

export const UpdateDishBodySchema = z
  .object({
    priceCents: priceCents.optional(),
    isAvailable: z.boolean().optional(),
  })
  .refine(atLeastOneField, { message: 'Provide priceCents and/or isAvailable' });

export type UpdateStallBody = z.infer<typeof UpdateStallBodySchema>;
// z.output: the shape after defaults are filled in.
export type CreateDishBody = z.output<typeof CreateDishBodySchema>;
export type UpdateDishBody = z.infer<typeof UpdateDishBodySchema>;
export type UpdateDishAvailabilityBody = z.infer<typeof UpdateDishAvailabilityBodySchema>;
export type MoveDishBody = z.infer<typeof MoveDishBodySchema>;
export type UpdateDishFeaturedBody = z.infer<typeof UpdateDishFeaturedBodySchema>;
