// Values of stream keys: read by entry id (oldest first), add and remove entries; Redis cannot change an entry.
// Replaces the stream parts of /apiv1 and /apiv2. Keys are created with POST /keys and deleted with DELETE /keys.

import {
  Body,
  BodyParam,
  CovenixError,
  Delete,
  Get,
  HttpResponse,
  Paginate,
  Post,
  Query,
  QueryParam,
  Returns,
  ReturnsProblem,
  Route,
  Summary,
  Tags,
} from 'covenix';
import { z } from 'zod';
import type { ConnectionWrapper } from '../../connections.js';
import * as streamService from '../../services/stream.js';
import { fromBytes, toBytes } from '../binary.js';
import { RedisConnections } from '../params.js';
import { connectionById, redisCommand, requireType } from '../redis.js';
import { AddStreamEntryRequest, StreamEntryQuery, StreamQuery, StreamValue } from '../schemas/index.js';
import { Authenticated, Writes } from '../security.js';

// method names are the operationIds, unique in the API
@Route('streams')
@Tags('values')
@Authenticated()
export class StreamController {
  @Get('')
  @Summary('Entries of a stream key, oldest first, from an entry id on')
  @Query(StreamQuery)
  @Paginate({ param: 'start', next: 'next' })
  @Returns(200, StreamValue)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a stream' })
  async getStream(
    @QueryParam() query: StreamQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<StreamValue> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'stream');
    const page = await redisCommand(streamService.getStreamPageBytes(redis, key, query.start, query.count));
    const value: StreamValue = {
      type: 'stream',
      entries: page.entries.map((entry) => ({
        id: entry.id,
        fields: entry.fields.map((f) => {
          const name = fromBytes(f.name);
          const fieldValue = fromBytes(f.value);
          return {
            name: name.text,
            nameEncoding: name.encoding,
            value: fieldValue.text,
            valueEncoding: fieldValue.encoding,
          };
        }),
      })),
      length: page.length,
    };
    if (page.next) value.next = page.next;
    return value;
  }

  @Post('entries')
  @Summary('Add an entry to a stream')
  @Writes()
  @Body(AddStreamEntryRequest)
  @Returns(201, z.object({ id: z.string().meta({ description: 'Id of the new entry' }) }))
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a stream' })
  @ReturnsProblem(422, { description: 'Invalid request, or Redis refused the id (not greater than the last one)' })
  async addStreamEntry(
    @BodyParam() body: AddStreamEntryRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<HttpResponse<{ id: string }>> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    await requireType(redis, key, 'stream');
    const fields = body.fields.map((f) => ({
      name: toBytes(f.name, f.nameEncoding),
      value: toBytes(f.value, f.valueEncoding),
    }));
    const id = await redisCommand(streamService.addStreamEntryBytes(redis, key, body.id, fields));
    return new HttpResponse({ id }, { status: 201 });
  }

  @Delete('entries')
  @Summary('Remove an entry from a stream')
  @Writes()
  @Query(StreamEntryQuery)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no such entry' })
  @ReturnsProblem(409, { description: 'The key is not a stream' })
  async deleteStreamEntry(
    @QueryParam() query: StreamEntryQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'stream');
    if (!(await redisCommand(streamService.removeStreamEntryBytes(redis, key, query.id)))) {
      throw new CovenixError(404, 'No such entry');
    }
  }
}
