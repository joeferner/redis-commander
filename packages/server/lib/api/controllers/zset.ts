// Values of sorted set keys: read by index (highest score first), add members, change scores and members, remove
// members. Replaces the sorted set parts of /apiv1 and /apiv2. Keys are created with POST /keys and deleted with
// DELETE /keys; removing the last member deletes the key (Redis).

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
import * as zsetService from '../../services/zset.js';
import { fromBytes, toBytes } from '../binary.js';
import { RedisConnections } from '../params.js';
import { connectionById, redisCommand, requireType } from '../redis.js';
import { AddZSetMemberRequest, MemberQuery, RangeQuery, UpdateZSetMemberRequest, ZSetValue } from '../schemas/index.js';
import { Authenticated, Writes } from '../security.js';

// method names are the operationIds, unique in the API
@Route('zsets')
@Tags('values')
@Authenticated()
export class ZSetController {
  @Get('')
  @Summary('Members of a sorted set key with their scores, by index, highest score first')
  @Query(RangeQuery)
  @Paginate({ param: 'start' })
  @Returns(200, ZSetValue)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a sorted set' })
  async getZSet(
    @QueryParam() query: RangeQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<ZSetValue> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'zset');
    const page = await redisCommand(zsetService.getZSetPageBytes(redis, key, query.start, query.count));
    return {
      type: 'zset',
      start: query.start,
      members: page.members.map(({ member: bytes, score }) => {
        const member = fromBytes(bytes);
        return { member: member.text, memberEncoding: member.encoding, score };
      }),
      length: page.length,
    };
  }

  @Post('members')
  @Summary('Add a member to a sorted set')
  @Writes()
  @Body(AddZSetMemberRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a sorted set, or the member exists' })
  async addZSetMember(
    @BodyParam() body: AddZSetMemberRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    await requireType(redis, key, 'zset');
    const member = toBytes(body.member, body.memberEncoding);
    if (!(await redisCommand(zsetService.addZSetMemberBytes(redis, key, member, body.score)))) {
      throw new CovenixError(409, 'The member exists');
    }
  }

  @Put('members')
  @Summary('Change the score of a member of a sorted set, and optionally the member')
  @Writes()
  @Body(UpdateZSetMemberRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no such member' })
  @ReturnsProblem(409, { description: 'The key is not a sorted set, or the new member exists' })
  async updateZSetMember(
    @BodyParam() body: UpdateZSetMemberRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    const member = toBytes(body.member, body.memberEncoding);
    await requireType(redis, key, 'zset');
    if ((await redisCommand(zsetService.zsetScore(redis, key, member))) === null) {
      throw new CovenixError(404, 'No such member');
    }
    const newMember = body.newMember === undefined ? member : toBytes(body.newMember, body.newMemberEncoding);
    if (member.equals(newMember)) {
      await redisCommand(zsetService.setZSetScore(redis, key, member, body.score));
      return;
    }
    // replacing it would merge two members into one
    if ((await redisCommand(zsetService.zsetScore(redis, key, newMember))) !== null) {
      throw new CovenixError(409, 'The new member exists');
    }
    await redisCommand(zsetService.replaceZSetMemberBytes(redis, key, member, newMember, body.score));
  }

  @Delete('members')
  @Summary('Remove a member from a sorted set')
  @Writes()
  @Query(MemberQuery)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no such member' })
  @ReturnsProblem(409, { description: 'The key is not a sorted set' })
  async deleteZSetMember(
    @QueryParam() query: MemberQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'zset');
    const member = toBytes(query.member, query.memberEncoding);
    if (!(await redisCommand(zsetService.removeZSetMemberBytes(redis, key, member)))) {
      throw new CovenixError(404, 'No such member');
    }
  }
}
