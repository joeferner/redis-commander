// Values of string keys. Replaces the string parts of GET /apiv2/key and POST /apiv2/key (stringValue).
// Keys are created with POST /keys and deleted with DELETE /keys.

import { Body, BodyParam, Get, Put, Query, QueryParam, Returns, ReturnsProblem, Route, Summary, Tags } from 'covenix';
import type { ConnectionWrapper } from '../../connections.js';
import * as stringService from '../../services/string.js';
import { fromBytes, toBytes } from '../binary.js';
import { RedisConnections } from '../params.js';
import { connectionById, redisCommand, requireType } from '../redis.js';
import { KeyQuery, SetStringRequest, StringValue, type KeyRef } from '../schemas/index.js';
import { Authenticated, Writes } from '../security.js';

/** injects the whole query string parsed by @Query
 *  TODO: use @QueryParam() once its name is optional: https://github.com/joeferner/covenix/issues/63
 */
const QueryObject = QueryParam as unknown as () => ParameterDecorator;

// method names are the operationIds, unique in the API
@Route('strings')
@Tags('values')
@Authenticated()
export class StringController {
  @Get('')
  @Summary('Value of a string key')
  @Query(KeyQuery)
  @Returns(200, StringValue)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a string' })
  async getString(
    @QueryObject() query: KeyRef,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<StringValue> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'string');
    const value = fromBytes((await redisCommand(stringService.getStringBytes(redis, key))) ?? Buffer.alloc(0));
    return { type: 'string', value: value.text, valueEncoding: value.encoding };
  }

  @Put('')
  @Summary('Replace the value of a string key')
  @Writes()
  @Body(SetStringRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a string' })
  async setString(
    @BodyParam() body: SetStringRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    // SET would replace a key of any type
    await requireType(redis, key, 'string');
    await redisCommand(stringService.replaceStringBytes(redis, key, toBytes(body.value, body.valueEncoding)));
  }
}
