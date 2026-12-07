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
  imageUrl: z.string().nullable(),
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
