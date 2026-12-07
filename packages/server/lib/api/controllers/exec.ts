// The CLI: runs a command line, the reply of Redis as a tree. Replaces POST /apiv1/exec and /apiv2/exec.
// The command list of the autocomplete is GET /commands (ServerController).

import {
  Body,
  BodyParam,
  CovenixError,
  Description,
  Post,
  Returns,
  ReturnsProblem,
  Route,
  Summary,
  Tags,
} from 'covenix';
import { ReplyError } from 'ioredis';
import type { ConnectionWrapper } from '../../connections.js';
import * as execService from '../../services/exec.js';
import { fromBytes } from '../binary.js';
import { ReadOnlyMode, RedisConnections } from '../params.js';
import { connectionById } from '../redis.js';
import { ExecRequest, RedisReply } from '../schemas/index.js';
import { Authenticated } from '../security.js';

/** the reply of Redis (strings as Buffer, errors in arrays as Error) as a tree */
export function toRedisReply(reply: unknown): RedisReply {
  if (reply === null || reply === undefined) return { type: 'nil' };
  if (Buffer.isBuffer(reply)) {
    const value = fromBytes(reply);
    return { type: 'string', value: value.text, valueEncoding: value.encoding };
  }
  if (typeof reply === 'number') return { type: 'integer', value: reply };
  if (typeof reply === 'string') return { type: 'string', value: reply, valueEncoding: 'utf8' };
  if (Array.isArray(reply)) return { type: 'array', items: reply.map(toRedisReply) };
  if (reply instanceof Error) return { type: 'error', message: reply.message };
  throw new Error(`unexpected reply of Redis of type ${typeof reply}`);
}

// method names are the operationIds, unique in the API
@Route('exec')
@Tags('cli')
@Authenticated()
export class ExecController {
  @Post('')
  @Summary('Run a command line of the CLI')
  @Description(
    'An error reply of Redis (e.g. an unknown command) is a reply of type "error", not an error of the request. ' +
      'In read-only mode only read commands run. MULTI and MONITOR are not supported. All users share one ' +
      'connection per server: commands changing it (SELECT, SUBSCRIBE, QUIT) or blocking it affect everybody.',
  )
  @Body(ExecRequest)
  @Returns(200, RedisReply)
  @ReturnsProblem(403, { description: 'Read-only mode and the command is not a read command' })
  @ReturnsProblem(404, { description: 'No connection with this id' })
  @ReturnsProblem(422, { description: 'Invalid request, or the command is not supported' })
  async execCommand(
    @BodyParam() body: ExecRequest,
    @RedisConnections() connections: ConnectionWrapper,
    @ReadOnlyMode() readOnly: boolean,
  ): Promise<RedisReply> {
    const redis = connectionById(connections, body.connectionId);
    try {
      return toRedisReply(await execService.runCommandBytes(redis, body.command, readOnly));
    } catch (err) {
      if (err instanceof execService.CommandRefusedError) {
        throw new CovenixError(err.reason === 'readOnly' ? 403 : 422, err.message);
      }
      if (err instanceof (ReplyError as new () => Error)) return { type: 'error', message: err.message };
      throw err;
    }
  }
}
