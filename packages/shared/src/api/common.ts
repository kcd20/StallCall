import { z } from 'zod';

// Same shape as Fastify's built-in errors, so clients see one error format
// from every service.
export const ErrorSchema = z.object({
  statusCode: z.int(),
  error: z.string(),
  message: z.string(),
});

export const HealthSchema = z.object({
  status: z.literal('ok'),
  service: z.string(),
});
