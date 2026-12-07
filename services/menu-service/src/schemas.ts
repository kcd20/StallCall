import { z } from 'zod';

// Each schema is used three ways: Fastify validates requests and responses
// with it, Swagger turns it into API docs, and z.infer turns it into a
// TypeScript type. One definition, so the three can never disagree.

export const StallSummarySchema = z.object({
  id: z.uuid(),
  name: z.string(),
  stallNumber: z.string().describe('e.g. "#01-23"'),
  hawkerCentre: z.string(),
  cuisine: z.string(),
  isOpen: z.boolean(),
  avgPrepMinutes: z.int().nonnegative(),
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
    .describe('A full URL, or a path on this service such as /images/dishes/laksa.svg'),
});

export const StallDetailSchema = StallSummarySchema.extend({
  dishes: z.array(DishSchema),
});

export const StallListSchema = z.object({
  stalls: z.array(StallSummarySchema),
});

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

// Same shape as Fastify's built-in errors, so clients see one error format.
export const ErrorSchema = z.object({
  statusCode: z.int(),
  error: z.string(),
  message: z.string(),
});

export const HealthSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
});

export type StallSummary = z.infer<typeof StallSummarySchema>;
export type Dish = z.infer<typeof DishSchema>;
export type StallDetail = z.infer<typeof StallDetailSchema>;
export type UpdateStallBody = z.infer<typeof UpdateStallBodySchema>;
// z.output: the shape after defaults are filled in.
export type CreateDishBody = z.output<typeof CreateDishBodySchema>;
export type UpdateDishBody = z.infer<typeof UpdateDishBodySchema>;
