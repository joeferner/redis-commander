// Values of hash keys: read by HSCAN cursor (large values left out, ui.maxHashFieldSize), read one field, add, change
// and remove fields. Replaces the hash parts of /apiv1 and /apiv2. Keys are created with POST /keys and deleted with
// DELETE /keys; removing the last field deletes the key (Redis).

import {
  Body,
  BodyParam,
  CovenixError,
  Delete,
  Description,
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
import config from 'config';
import type { ConnectionWrapper } from '../../connections.js';
import * as hashService from '../../services/hash.js';
import { fromBytes, toBytes } from '../binary.js';
import { RedisConnections } from '../params.js';
import { connectionById, redisCommand, requireType } from '../redis.js';
import {
  AddHashFieldRequest,
  HashField,
  HashFieldQuery,
  HashValue,
  ScanQuery,
  UpdateHashFieldRequest,
} from '../schemas/index.js';
import { Authenticated, Writes } from '../security.js';

// method names are the operationIds, unique in the API
@Route('hashes')
@Tags('values')
@Authenticated()
export class HashController {
  @Get('')
  @Summary('Fields of a hash key, a part at a time')
  @Description(
    'One HSCAN step: read from cursor "0" and pass the returned cursor until it is "0" again. ' +
      'A field may be returned more than once if the hash changes meanwhile. Values with ui.maxHashFieldSize bytes ' +
      'or more are left out (0: no limit), read them with GET /hashes/fields.',
  )
  @Query(ScanQuery)
  @Paginate({ param: 'cursor', next: 'cursor', end: '0' })
  @Returns(200, HashValue)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a hash' })
  async getHash(
    @QueryParam() query: ScanQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<HashValue> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'hash');
    const maxFieldSize = config.get<number>('ui.maxHashFieldSize');
    const page = await redisCommand(hashService.scanHashBytes(redis, key, query.cursor, query.count, maxFieldSize));
    return {
      type: 'hash',
      cursor: page.cursor,
      fields: page.fields.map((entry) => {
        const field = fromBytes(entry.field);
        const out: HashValue['fields'][number] = {
          field: field.text,
          fieldEncoding: field.encoding,
          valueLength: entry.valueLength,
        };
        if (entry.value) {
          const value = fromBytes(entry.value);
          out.value = value.text;
          out.valueEncoding = value.encoding;
        }
        return out;
      }),
      length: page.length,
    };
  }

  @Get('fields')
  @Summary('One field of a hash with its whole value')
  @Query(HashFieldQuery)
  @Returns(200, HashField)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no such field' })
  @ReturnsProblem(409, { description: 'The key is not a hash' })
  async getHashField(
    @QueryParam() query: HashFieldQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<HashField> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    const fieldBytes = toBytes(query.field, query.fieldEncoding);
    await requireType(redis, key, 'hash');
    const valueBytes = await redisCommand(hashService.getHashFieldBytes(redis, key, fieldBytes));
    if (valueBytes === null) throw new CovenixError(404, 'No such field');
    const field = fromBytes(fieldBytes);
    const value = fromBytes(valueBytes);
    return { field: field.text, fieldEncoding: field.encoding, value: value.text, valueEncoding: value.encoding };
  }

  @Post('fields')
  @Summary('Add a field to a hash')
  @Writes()
  @Body(AddHashFieldRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a hash, or the field exists' })
  async addHashField(
    @BodyParam() body: AddHashFieldRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    await requireType(redis, key, 'hash');
    const field = toBytes(body.field, body.fieldEncoding);
    const value = toBytes(body.value, body.valueEncoding);
    if (!(await redisCommand(hashService.addHashFieldBytes(redis, key, field, value)))) {
      throw new CovenixError(409, 'The field exists');
    }
  }

  @Put('fields')
  @Summary('Change the value of a field of a hash, and optionally its name')
  @Writes()
  @Body(UpdateHashFieldRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no such field' })
  @ReturnsProblem(409, { description: 'The key is not a hash, or a field with the new name exists' })
  async updateHashField(
    @BodyParam() body: UpdateHashFieldRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    const field = toBytes(body.field, body.fieldEncoding);
    const value = toBytes(body.value, body.valueEncoding);
    await requireType(redis, key, 'hash');
    if (!(await redisCommand(hashService.hasHashField(redis, key, field)))) {
      throw new CovenixError(404, 'No such field');
    }
    const newField = body.newField === undefined ? field : toBytes(body.newField, body.newFieldEncoding);
    if (field.equals(newField)) {
      await redisCommand(hashService.setHashFieldBytes(redis, key, field, value));
      return;
    }
    // renaming it would replace the other field
    if (await redisCommand(hashService.hasHashField(redis, key, newField))) {
      throw new CovenixError(409, 'A field with the new name exists');
    }
    await redisCommand(hashService.replaceHashFieldBytes(redis, key, field, newField, value));
  }

  @Delete('fields')
  @Summary('Remove a field from a hash')
  @Writes()
  @Query(HashFieldQuery)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no such field' })
  @ReturnsProblem(409, { description: 'The key is not a hash' })
  async deleteHashField(
    @QueryParam() query: HashFieldQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'hash');
    if (
      !(await redisCommand(hashService.removeHashFieldBytes(redis, key, toBytes(query.field, query.fieldEncoding))))
    ) {
      throw new CovenixError(404, 'No such field');
    }
  }
}
