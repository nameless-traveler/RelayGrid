import { z } from 'zod';

/** `GET /v1/me`: who the session belongs to. */
export const meResponseSchema = z
  .object({
    user: z
      .object({
        id: z.uuid(),
        email: z.email(),
        name: z.string(),
      })
      .meta({ id: 'User' }),
  })
  .meta({ id: 'MeResponse' });

export type MeResponse = z.infer<typeof meResponseSchema>;
