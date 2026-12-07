// Documents of JSON keys (RedisJSON module, type ReJSON-RL). Replaces the ReJSON parts of GET /apiv2/key and
// POST /apiv2/key. Keys are created with POST /keys and deleted with DELETE /keys.

import {
  Body,
  BodyParam,
  CovenixError,
  Get,
  Put,
  Query,
  QueryParam,
  Returns,
  ReturnsProblem,
  Route,
  Summary,
  Tags,
} from 'covenix';
import type { ConnectionWrapper } from '../../connections.js';
import * as rejsonService from '../../services/rejson.js';
import { toBytes } from '../binary.js';
import { RedisConnections } from '../params.js';
import { connectionById, redisCommand, requireType } from '../redis.js';
import { KeyQuery, ReJsonValue, SetJsonRequest, type KeyRef } from '../schemas/index.js';
import { Authenticated, Writes } from '../security.js';

/** injects the whole query string parsed by @Query
 *  TODO: use @QueryParam() once its name is optional: https://github.com/joeferner/covenix/issues/63
 */
const QueryObject = QueryParam as unknown as () => ParameterDecorator;

/** the RedisJSON type name of TYPE */
const JSON_TYPE = 'ReJSON-RL';

// method names are the operationIds, unique in the API
@Route('json')
@Tags('values')
@Authenticated()
export class ReJsonController {
  @Get('')
  @Summary('Document of a JSON key (RedisJSON)')
  @Query(KeyQuery)
  @Returns(200, ReJsonValue)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a JSON document' })
  async getJson(
    @QueryObject() query: KeyRef,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<ReJsonValue> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, JSON_TYPE);
    const text = await redisCommand(rejsonService.getJsonText(redis, key));
    if (text === null) throw new CovenixError(404, 'No such key');
    return { type: JSON_TYPE, value: JSON.parse(text) as ReJsonValue['value'] };
  }

  @Put('')
  @Summary('Replace the document of a JSON key (RedisJSON)')
  @Writes()
  @Body(SetJsonRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a JSON document' })
  async setJson(@BodyParam() body: SetJsonRequest, @RedisConnections() connections: ConnectionWrapper): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    await requireType(redis, key, JSON_TYPE);
    if (!(await redisCommand(rejsonService.replaceJson(redis, key, JSON.stringify(body.value))))) {
      throw new CovenixError(404, 'No such key');
    }
  }
}
