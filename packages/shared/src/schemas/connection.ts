import { z } from 'zod';

/** id of a Redis connection of Redis Commander, as listed by the connections endpoint. Its format is not part of
 *  the API (today e.g. "R:host:port:db" or "S:sentinel:port:group:db").
 */
export const ConnectionId = z
  .string()
  .min(1)
  .max(1024)
  .meta({
    id: 'ConnectionId',
    description: 'Id of a Redis connection, as listed by the connections endpoint. Its format is not part of the API.',
    examples: ['R:localhost:6379:0'],
  });
export type ConnectionId = z.infer<typeof ConnectionId>;
