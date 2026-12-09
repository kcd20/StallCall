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
  StallDetailSchema,
  StallListSchema,
  StallSummarySchema,
  type Dish,
  type StallDetail,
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

export const UpdateStallBodySchema = z
  .object({
    isOpen: z.boolean().optional(),
    avgPrepMinutes: z.int().min(1).max(120).optional(),
  })
  .refine(atLeastOneField, { message: 'Provide isOpen and/or avgPrepMinutes' });

export const CreateDishBodySchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).default(''),
  priceCents,
  isAvailable: z.boolean().default(true),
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
