/**
 * Commands of the web CLI.
 */

import { splitCommandLine } from '@redis-commander/shared';
import * as redisCoreCmds from '../redisCommands/redisCore.js';
import type { RedisConnection } from '../types.js';

/** thrown by runCommand() for commands not allowed */
export class CommandRefusedError extends Error {}

/** check if given command is a read-only command for the connection.
 *  If server supports listing all commands this list includes all commands the server
 *  understands (also plugin commands). If server does not support "command" commando
 *  this check is done again a hardcoded list of read-only commands, therefore may miss
 *  some legit commands for newer servers or servers with extra plugins enabled.
 *
 *  @param command command name in lower case to check
 *  @param connection active redis connection object with optional additional command list attached
 *  @return true if command does not modify state of server
 */
export function isReadOnlyCommand(command: string, connection: RedisConnection): boolean {
  // check dynamic command list for this connection if available
  const commandList = connection.options.commandList;
  if (commandList && commandList.ro.length > 0) {
    return commandList.ro.some((cmd) => cmd === command);
  } else {
    // fallback hardcoded list
    const commandUpper = command.toUpperCase();
    const commandSpace = commandUpper + ' ';
    return redisCoreCmds.readCmds.some(function (roCmd) {
      return roCmd === commandUpper || roCmd.startsWith(commandSpace);
    });
  }
}

/** runs a command line of the web CLI (quoted like redis-cli does) and returns the reply of Redis.
 *  Throws CommandRefusedError for write commands in read-only mode and commands not supported,
 *  errors of Redis (e.g. an unknown command) are thrown as they are.
 */
export async function runCommand(redis: RedisConnection, commandLine: string, readOnly: boolean): Promise<unknown> {
  const parts = splitCommandLine(commandLine.trim());
  const commandName = (parts[0] ?? '').toLowerCase();

  // must be in our white list to be allowed in read only mode
  if (readOnly && !isReadOnlyCommand(commandName, redis)) {
    throw new CommandRefusedError('Command not read-only');
  }

  // block MULTI command as long as no support implemented. breaks too many things currently
  // same for MONITOR (#424)
  if (commandName === 'multi' || commandName === 'monitor') {
    throw new CommandRefusedError(`Command ${commandName} not supported via web cli`);
  }

  // check if command is valid is done by ioredis if called with
  // 'connection.call(command, ...)', an unknown command rejects the promise
  // but throws Error if called via 'connection[commandName].apply(connection, ...)'
  return redis.call(commandName, parts.slice(1));
}

/** the commands offered by the autocomplete of the web CLI */
export function commandNames(readOnly: boolean): readonly string[] {
  return readOnly ? redisCoreCmds.readCmds : [...redisCoreCmds.readCmds, ...redisCoreCmds.writeCmds];
}
