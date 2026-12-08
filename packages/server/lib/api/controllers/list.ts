// Values of list keys: read by index, add, replace and remove elements. Replaces the list parts of /apiv1 and /apiv2.
// Keys are created with POST /keys and deleted with DELETE /keys; removing the last element deletes the key (Redis).

import {
  Body,
  BodyParam,
  CovenixError,
  Delete,
  Get,
  Paginate,
  Post,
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
import * as listService from '../../services/list.js';
import { fromBytes, toBytes } from '../binary.js';
import { RedisConnections } from '../params.js';
import { connectionById, redisCommand, requireType } from '../redis.js';
import { AddListItemRequest, ListItemQuery, ListValue, RangeQuery, SetListItemRequest } from '../schemas/index.js';
import { Authenticated, Writes } from '../security.js';

// method names are the operationIds, unique in the API
@Route('lists')
@Tags('values')
@Authenticated()
export class ListController {
  @Get('')
  @Summary('Elements of a list key, by index')
  @Query(RangeQuery)
  @Paginate({ param: 'start' })
  @Returns(200, ListValue)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a list' })
  async getList(
    @QueryParam() query: RangeQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<ListValue> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'list');
    const page = await redisCommand(listService.getListPageBytes(redis, key, query.start, query.count));
    return {
      type: 'list',
      start: query.start,
      items: page.items.map((item) => {
        const value = fromBytes(item);
        return { value: value.text, valueEncoding: value.encoding };
      }),
      length: page.length,
    };
  }

  @Post('items')
  @Summary('Add an element at the head or the tail of a list')
  @Writes()
  @Body(AddListItemRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a list' })
  async addListItem(
    @BodyParam() body: AddListItemRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    await requireType(redis, key, 'list');
    // LPUSHX/RPUSHX: does not create the key if it was deleted meanwhile
    const value = toBytes(body.value, body.valueEncoding);
    if (!(await redisCommand(listService.pushListItem(redis, key, value, body.position)))) {
      throw new CovenixError(404, 'No such key');
    }
  }

  @Put('items')
  @Summary('Replace the element at an index of a list')
  @Writes()
  @Body(SetListItemRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no element at the index' })
  @ReturnsProblem(409, { description: 'The key is not a list' })
  async setListItem(
    @BodyParam() body: SetListItemRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    await requireType(redis, key, 'list');
    const value = toBytes(body.value, body.valueEncoding);
    if (!(await redisCommand(listService.setListItem(redis, key, body.index, value)))) {
      throw new CovenixError(404, 'No element at this index');
    }
  }

  @Delete('items')
  @Summary('Remove the element at an index of a list')
  @Writes()
  @Query(ListItemQuery)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no element at the index' })
  @ReturnsProblem(409, { description: 'The key is not a list' })
  async deleteListItem(
    @QueryParam() query: ListItemQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'list');
    if (!(await redisCommand(listService.removeListItem(redis, key, query.index)))) {
      throw new CovenixError(404, 'No element at this index');
    }
  }
}
