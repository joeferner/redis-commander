// Values of set keys: read by SSCAN cursor, add, replace and remove members. Replaces the set parts of /apiv1 and
// /apiv2. Keys are created with POST /keys and deleted with DELETE /keys; removing the last member deletes the key.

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
import type { ConnectionWrapper } from '../../connections.js';
import * as setService from '../../services/set.js';
import { fromBytes, toBytes } from '../binary.js';
import { RedisConnections } from '../params.js';
import { connectionById, redisCommand, requireType } from '../redis.js';
import { AddSetMemberRequest, MemberQuery, ReplaceSetMemberRequest, ScanQuery, SetValue } from '../schemas/index.js';
import { Authenticated, Writes } from '../security.js';

// method names are the operationIds, unique in the API
@Route('sets')
@Tags('values')
@Authenticated()
export class SetController {
  @Get('')
  @Summary('Members of a set key, a part at a time')
  @Description(
    'One SSCAN step: read from cursor "0" and pass the returned cursor until it is "0" again. ' +
      'A member may be returned more than once if the set changes meanwhile.',
  )
  @Query(ScanQuery)
  @Paginate({ param: 'cursor', next: 'cursor', end: '0' })
  @Returns(200, SetValue)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a set' })
  async getSet(@QueryParam() query: ScanQuery, @RedisConnections() connections: ConnectionWrapper): Promise<SetValue> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'set');
    const page = await redisCommand(setService.scanSetBytes(redis, key, query.cursor, query.count));
    return {
      type: 'set',
      cursor: page.cursor,
      members: page.members.map((bytes) => {
        const member = fromBytes(bytes);
        return { member: member.text, memberEncoding: member.encoding };
      }),
      length: page.length,
    };
  }

  @Post('members')
  @Summary('Add a member to a set')
  @Writes()
  @Body(AddSetMemberRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, or no such key' })
  @ReturnsProblem(409, { description: 'The key is not a set, or the member exists' })
  async addSetMember(
    @BodyParam() body: AddSetMemberRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    await requireType(redis, key, 'set');
    if (!(await redisCommand(setService.addSetMemberBytes(redis, key, toBytes(body.member, body.memberEncoding))))) {
      throw new CovenixError(409, 'The member exists');
    }
  }

  @Put('members')
  @Summary('Replace a member of a set')
  @Writes()
  @Body(ReplaceSetMemberRequest)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no such member' })
  @ReturnsProblem(409, { description: 'The key is not a set, or the new member exists' })
  async replaceSetMember(
    @BodyParam() body: ReplaceSetMemberRequest,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, body.connectionId);
    const key = toBytes(body.key, body.keyEncoding);
    const member = toBytes(body.member, body.memberEncoding);
    const newMember = toBytes(body.newMember, body.newMemberEncoding);
    await requireType(redis, key, 'set');
    if (!(await redisCommand(setService.isSetMember(redis, key, member)))) {
      throw new CovenixError(404, 'No such member');
    }
    if (member.equals(newMember)) return;
    // replacing it would merge two members into one
    if (await redisCommand(setService.isSetMember(redis, key, newMember))) {
      throw new CovenixError(409, 'The new member exists');
    }
    await redisCommand(setService.replaceSetMemberBytes(redis, key, member, newMember));
  }

  @Delete('members')
  @Summary('Remove a member from a set')
  @Writes()
  @Query(MemberQuery)
  @Returns(204)
  @ReturnsProblem(404, { description: 'No connection with this id, no such key, or no such member' })
  @ReturnsProblem(409, { description: 'The key is not a set' })
  async deleteSetMember(
    @QueryParam() query: MemberQuery,
    @RedisConnections() connections: ConnectionWrapper,
  ): Promise<void> {
    const redis = connectionById(connections, query.connectionId);
    const key = toBytes(query.key, query.keyEncoding);
    await requireType(redis, key, 'set');
    if (
      !(await redisCommand(setService.removeSetMemberBytes(redis, key, toBytes(query.member, query.memberEncoding))))
    ) {
      throw new CovenixError(404, 'No such member');
    }
  }
}
