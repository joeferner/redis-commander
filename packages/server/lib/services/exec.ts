/**
 * Commands of the web CLI.
 */

import { splitCommandLine } from '@redis-commander/shared';
import * as redisCoreCmds from '../redisCommands/redisCore.js';
import type { RedisConnection } from '../types.js';

/** thrown by runCommand() for commands not allowed: write commands in read-only mode, commands not supported */
export class CommandRefusedError extends Error {
  constructor(
    message: string,
    readonly reason: 'readOnly' | 'unsupported',
  ) {
    super(message);
  }
}

/** commands the CLI does not run: MULTI is not supported (yet), MONITOR (#424) */
const UNSUPPORTED_COMMANDS = new Set(['multi', 'monitor']);

/** a word of a command in the fallback list that is a subcommand (e.g. "GET" of "CONFIG GET parameter"),
 *  not an argument placeholder (lower case, e.g. "key") or an optional part (e.g. "[section]") */
const SUBCOMMAND = /^[A-Z][A-Z-]*$/;

/** check if given command is a read-only command for the connection.
 *  If server supports listing all commands this list includes all commands the server
 *  understands (also plugin commands). If server does not support "command" commando
 *  this check is done again a hardcoded list of read-only commands, therefore may miss
 *  some legit commands for newer servers or servers with extra plugins enabled.
 *  An entry of the hardcoded list with a subcommand (e.g. "CONFIG GET parameter") allows
 *  only this subcommand, not the other ones of the command (e.g. "CONFIG SET").
 *
 *  @param command command name in lower case to check
 *  @param args arguments of the command, the first one is the subcommand for commands having some
 *  @param connection active redis connection object with optional additional command list attached
 *  @return true if command does not modify state of server
 */
export function isReadOnlyCommand(command: string, args: readonly string[], connection: RedisConnection): boolean {
  // check dynamic command list for this connection if available
  const commandList = connection.options.commandList;
  if (commandList && commandList.ro.length > 0) {
    return commandList.ro.some((cmd) => cmd === command);
  } else {
    // fallback hardcoded list
    const commandUpper = command.toUpperCase();
    const subcommandUpper = (args[0] ?? '').toUpperCase();
    return redisCoreCmds.readCmds.some(function (roCmd) {
      const [name, second] = roCmd.split(' ');
      if (name !== commandUpper) return false;
      return second === undefined || !SUBCOMMAND.test(second) || second === subcommandUpper;
    });
  }
}

/** the name (lower case) and the arguments of a command line of the web CLI (quoted like redis-cli does).
 *  Throws CommandRefusedError for write commands in read-only mode and commands not supported.
 */
function checkedCommand(redis: RedisConnection, commandLine: string, readOnly: boolean): [string, string[]] {
  const parts = splitCommandLine(commandLine.trim());
  const commandName = (parts[0] ?? '').toLowerCase();
  const args = parts.slice(1);

  // must be in our white list to be allowed in read only mode
  if (readOnly && !isReadOnlyCommand(commandName, args, redis)) {
    throw new CommandRefusedError('Command not read-only', 'readOnly');
  }
  if (UNSUPPORTED_COMMANDS.has(commandName)) {
    throw new CommandRefusedError(`Command ${commandName} not supported via web cli`, 'unsupported');
  }
  return [commandName, args];
}

/** runs a command line of the web CLI (quoted like redis-cli does) and returns the reply of Redis.
 *  Throws CommandRefusedError for write commands in read-only mode and commands not supported,
 *  errors of Redis (e.g. an unknown command) are thrown as they are.
 */
export async function runCommand(redis: RedisConnection, commandLine: string, readOnly: boolean): Promise<unknown> {
  const [commandName, args] = checkedCommand(redis, commandLine, readOnly);
  // check if command is valid is done by ioredis if called with
  // 'connection.call(command, ...)', an unknown command rejects the promise
  // but throws Error if called via 'connection[commandName].apply(connection, ...)'
  return redis.call(commandName, args);
}

/** as runCommand(), strings of the reply as bytes (Buffer) */
export async function runCommandBytes(
  redis: RedisConnection,
  commandLine: string,
  readOnly: boolean,
): Promise<unknown> {
  const [commandName, args] = checkedCommand(redis, commandLine, readOnly);
  // upper case: skips the reply transformers of lib/ioredis-stream.ts (registered for the lower case names), the
  // reply as Redis sends it
  return redis.callBuffer(commandName.toUpperCase(), args);
}

/** the commands offered by the autocomplete of the web CLI */
export function commandNames(readOnly: boolean): readonly string[] {
  return readOnly ? redisCoreCmds.readCmds : [...redisCoreCmds.readCmds, ...redisCoreCmds.writeCmds];
}
