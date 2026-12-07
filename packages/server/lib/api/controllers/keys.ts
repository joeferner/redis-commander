// Keys of all types: the key tree, search, type/TTL/size, create, rename, delete, TTL. Key names are binary-safe and
// sent in the query string (reads, delete) or the body, never in the url path. Replaces the key routes of /apiv2
// except the values (per type controllers).

import {
  Body,
  BodyParam,
  CovenixError,
  Delete,
  Description,
  Get,
  HttpResponse,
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
import { ReplyError } from 'ioredis';
import { z } from 'zod';
import type { ConnectionWrapper } from '../../connections.js';
import * as keyBytes from '../../services/keyBytes.js';
import type { RedisConnection } from '../../types.js';
import { fromBytes, toBytes } from '../binary.js';
import { RedisConnections } from '../params.js';
import {
  CreateKeyRequest,
  DeletePrefixRequest,
  KeyInfo,
  KeyQuery,
  KeyRef,
  KeySearchQuery,
  KeySearchResult,
  KeyTreePage,
  KeyTreeQuery,
  RenameKeyRequest,
  SetTtlRequest,
  type KeyTreeNode,
  type NewKeyValue,
} from '../schemas/index.js';
import { Authenticated, Writes } from '../security.js';

/** injects the whole query string parsed by @Query (covenix does it without a name, its typings require one)
 *  TODO: use @QueryParam() once its name is optional: https://github.com/joeferner/covenix/issues/63
 */
const QueryObject = QueryParam as unknown as () => ParameterDecorator;

/** the connection with this id, 404 if there is none */
export function connectionById(connections: ConnectionWrapper, connectionId: string): RedisConnection {
  const connection = connections.findByConnectionId(connectionId);
  if (!connection) throw new CovenixError(404, `No connection ${connectionId}`);
  return connection;
}

/** runs a Redis command, an error reply of Redis (e.g. WRONGTYPE, an invalid stream id) is a 422 with its message */
async function redisCommand<T>(command: Promise<T>): Promise<T> {
  try {
    return await command;
  } catch (err) {
    if (err instanceof (ReplyError as new () => Error)) throw new CovenixError(422, err.message);
    throw err;
  }
}

/** the value of a new key as bytes */
function newValueBytes(value: NewKeyValue): keyBytes.NewValueBytes {
  switch (value.type) {
    case 'string':
      return { type: 'string', value: toBytes(value.value, value.valueEncoding) };
    case 'list':
      return { type: 'list', items: value.items.map((i) => toBytes(i.value, i.valueEncoding)) };
    case 'set':
      return { type: 'set', members: value.members.map((m) => toBytes(m.member, m.memberEncoding)) };
    case 'zset':
      return {
        type: 'zset',
        members: value.members.map((m) => ({ member: toBytes(m.member, m.memberEncoding), score: m.score })),
      };
    case 'hash':
      return {
        type: 'hash',
        fields: value.fields.map((f) => ({
          field: toBytes(f.field, f.fieldEncoding),
          value: toBytes(f.value, f.valueEncoding),
        })),
      };
    case 'stream':
      return {
        type: 'stream',
        id: value.id,
        fields: value.fields.map((f) => ({
          name: toBytes(f.name, f.nameEncoding),
          value: toBytes(f.value, f.valueEncoding),
        })),
      };
    case 'ReJSON-RL':
      return { type: 'ReJSON-RL', json: JSON.stringify(value.value) };
  }
}

/** type, TTL and size of a key, 404 if it does not exist */
async function keyInfo(redis: RedisConnection, key: Buffer): Promise<KeyInfo> {
  const [type, ttl] = await Promise.all([keyBytes.keyType(redis, key), keyBytes.keyTtl(redis, key)]);
  if (type === 'none' || ttl === -2) throw new CovenixError(404, 'No such key');
  const name = fromBytes(key);
  const info: KeyInfo = { key: name.text, keyEncoding: name.encoding, type, ttl };
  const size = await keyBytes.keySize(redis, key, type);
  if (size !== undefined) info.size = size;
  return info;
}

// method names are the operationIds, unique in the API
@Route('keys')
@Tags('keys')
@Authenticated()
export class KeysController {
  @Get('tree')
  @Summary('A level of the key tree')
  @Description(
    'The keys starting with the prefix, grouped by the next part of their name (parts separated by the folding char ' +
      'of the connection): folders with their number of keys, and keys with their type and size. ' +
      'Sorted by bytes, paged. The top level shows the keys of redis.rootPattern.',
  )
  @Query(KeyTreeQuery)
  @Returns(200, KeyTreePage)
  @ReturnsProblem(404, { description: 'No connection with this id' })
  async getKeyTree(
    @QueryObject() query: z.infer<typeof KeyTreeQuery>,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<KeyTreePage> {
    const redis = connectionById(connections, query.connectionId);
    const prefix = toBytes(query.prefix, query.prefixEncoding);
    const pattern =
      prefix.length > 0 ? keyBytes.prefixPattern(prefix) : Buffer.from(config.get<string>('redis.rootPattern'));
    const keys = await redisCommand(keyBytes.findKeys(redis, pattern));
    const entries = keyBytes.groupKeyTreeLevel(keys, prefix, Buffer.from(redis.options.foldingChar));
    const page = entries.slice(query.offset, query.offset + query.limit);
    const nodes = await Promise.all(
      page.map(async (entry): Promise<KeyTreeNode> => {
        const name = fromBytes(entry.name);
        const node: KeyTreeNode = {
          name: name.text,
          nameEncoding: name.encoding,
          folder: entry.folder,
          count: entry.count,
        };
        // type and size of the keys of this page only
        if (!entry.folder)
          Object.assign(node, await keyBytes.keyTreeDetails(redis, Buffer.concat([prefix, entry.name])));
        return node;
      }),
    );
    return { nodes, total: entries.length };
  }

  @Get('search')
  @Summary('Search keys by a glob pattern')
  @Description('SCAN MATCH with the pattern, stops at the limit.')
  @Query(KeySearchQuery)
  @Returns(200, KeySearchResult)
  @ReturnsProblem(404, { description: 'No connection with this id' })
  async searchKeys(
    @QueryObject() query: z.infer<typeof KeySearchQuery>,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<KeySearchResult> {
    const redis = connectionById(connections, query.connectionId);
    const found = await redisCommand(
      keyBytes.searchKeys(redis, toBytes(query.pattern, query.patternEncoding), query.limit),
    );
    return {
      keys: found.keys.map((key) => {
        const name = fromBytes(key);
        return { key: name.text, keyEncoding: name.encoding };
      }),
      truncated: found.truncated,
    };
  }

  @Get('info')
  @Summary('Type, time to live and size of a key')
  @Query(KeyQuery)
  @Returns(200, KeyInfo)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  async getKeyInfo(@QueryObject() query: KeyRef, @RedisConnections() connections: ConnectionWrapper): Promise<KeyInfo> {
    const redis = connectionById(connections, query.connectionId);
    return keyInfo(redis, toBytes(query.key, query.keyEncoding));
  }

  @Post('')
  @Summary('Create a key with its initial value')
  @Writes()
  @Body(CreateKeyRequest)
  @Returns(201, KeyInfo)
  @ReturnsProblem(404, { description: 'No connection with this id' })
  @ReturnsProblem(409, { description: 'The key exists' })
  @ReturnsProblem(422, { description: 'Invalid request, or Redis refused the value (e.g. an invalid stream id)' })
  async createKey(
    @BodyParam() body: CreateKeyRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<HttpResponse<KeyInfo>> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    if (!(await redisCommand(keyBytes.createKey(redis, key, newValueBytes(body.value), body.ttl)))) {
      throw new CovenixError(409, 'The key exists');
    }
    return new HttpResponse(await keyInfo(redis, key), { status: 201 });
  }

  @Post('rename')
  @Summary('Rename a key')
  @Writes()
  @Body(RenameKeyRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'A key with the new name exists and overwrite is not set' })
  async renameKey(
    @BodyParam() body: RenameKeyRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const result = await redisCommand(
      keyBytes.renameKey(
        redis,
        toBytes(body.key, body.keyEncoding),
        toBytes(body.newKey, body.newKeyEncoding),
        body.overwrite,
      ),
    );
    if (result === 'missing') throw new CovenixError(404, 'No such key');
    if (result === 'exists') throw new CovenixError(409, 'A key with the new name exists');
  }

  @Put('ttl')
  @Summary('Set or remove the time to live of a key')
  @Writes()
  @Body(SetTtlRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  async setKeyTtl(@BodyParam() body: SetTtlRequest, @RedisConnections() connections: ConnectionWrapper): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    if (!(await redisCommand(keyBytes.setKeyTtl(redis, toBytes(body.key, body.keyEncoding), body.ttl)))) {
      throw new CovenixError(404, 'No such key');
    }
  }

  @Delete('')
  @Summary('Delete a key')
  @Writes()
  @Query(KeyQuery)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  async deleteKey(@QueryObject() query: KeyRef, @RedisConnections() connections: ConnectionWrapper): Promise<void> {
    const redis = connectionById(connections, query.connectionId);
    if (!(await redisCommand(keyBytes.deleteKey(redis, toBytes(query.key, query.keyEncoding))))) {
      throw new CovenixError(404, 'No such key');
    }
  }

  @Post('delete-prefix')
  @Summary('Delete all keys starting with a prefix')
  @Description('Deletes a branch of the key tree. The prefix must not be empty.')
  @Writes()
  @Body(DeletePrefixRequest)
  @Returns(200, z.object({ deleted: z.number().int().min(0) }))
  @ReturnsProblem(404, { description: 'No connection with this id' })
  async deleteKeysWithPrefix(
    @BodyParam() body: DeletePrefixRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<{ deleted: number }> {
    const redis = connectionById(connections, body.connectionId);
    const deleted = await redisCommand(keyBytes.deleteKeysWithPrefix(redis, toBytes(body.prefix, body.prefixEncoding)));
    return { deleted };
  }
}
