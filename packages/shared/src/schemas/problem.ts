import { z } from 'zod';

/** RFC 9457 Problem Details: the body of all error responses of the API (content type application/problem+json) */
export const ProblemDetails = z
  .object({
    type: z.string().meta({ description: 'URI of the problem type, "about:blank" if title says it all' }),
    title: z.string().meta({ description: 'Short summary, the HTTP status text by default' }),
    status: z.number().int().min(400).max(599),
    detail: z.string().optional().meta({ description: 'Explanation of this occurrence of the problem' }),
    errors: z
      .array(
        z.object({
          path: z.array(z.union([z.string(), z.number()])),
          message: z.string(),
        }),
      )
      .optional()
      .meta({ description: 'Validation errors of the request, one per invalid field' }),
  })
  .meta({ id: 'ProblemDetails', description: 'Error response (RFC 9457 Problem Details)' });
export type ProblemDetails = z.infer<typeof ProblemDetails>;
