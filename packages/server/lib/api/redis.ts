// Helpers of the controllers for Redis: the connection of a request, error replies of Redis, the type of a key

import { CovenixError } from 'covenix';
import { ReplyError } from 'ioredis';
import type { ConnectionWrapper } from '../connections.js';
import type { RedisConnection } from '../types.js';

/** the connection with this id, 404 if there is none */
export function connectionById(connections: ConnectionWrapper, connectionId: string): RedisConnection {
  const connection = connections.findByConnectionId(connectionId);
  if (!connection) throw new CovenixError(404, `No connection ${connectionId}`);
  return connection;
}

/** runs a Redis command, an error reply of Redis (e.g. WRONGTYPE, an invalid stream id) is a 422 with its message */
export async function redisCommand<T>(command: Promise<T>): Promise<T> {
  try {
    return await command;
  } catch (err) {
    if (err instanceof (ReplyError as new () => Error)) throw new CovenixError(422, err.message);
    throw err;
  }
}

/** checks the type of the key: 404 if it does not exist, 409 if it has another type */
export async function requireType(redis: RedisConnection, key: Buffer, type: string): Promise<void> {
  const actual = await redisCommand(redis.type(key));
  if (actual === 'none') throw new CovenixError(404, 'No such key');
  if (actual !== type) throw new CovenixError(409, `The key is of type ${actual}, not ${type}`);
}
