/*
 This file is taken from HFXBus (https://github.com/exocet-engineering/hfx-bus)

 HFXBus is a bus implementation for NodeJS backed by Redis Streams and PubSub.

 This is needed to add basic stream support to ioredis library as this is not supported
 with current versions (4.9.x)

 License for this file as taken from HFXBus Project: Apache License 2.0 as of 14.04.2019
 https://github.com/exocet-engineering/hfx-bus/blob/master/LICENSE

 Author: Exocet
 */

import { Redis } from 'ioredis';

type CustomParser = (key: string, value: unknown) => unknown;

/** the reply as array, an empty array if it is none */
const asArray = (reply: unknown): unknown[] => (Array.isArray(reply) ? reply : []);

const parseObjectResponse = (reply: unknown, customParser: CustomParser | null = null): unknown => {
  if (!Array.isArray(reply)) return reply;
  const data: Record<string, unknown> = {};
  for (let i = 0; i < reply.length; i += 2) {
    const key = String(reply[i]);
    const value: unknown = reply[i + 1];
    data[key] = customParser ? customParser(key, value) : value;
  }
  return data;
};

const parseMessageResponse = (reply: unknown): { id: unknown; data: unknown }[] => {
  if (!Array.isArray(reply)) return [];
  return reply.map((message: unknown) => {
    const [id, data] = asArray(message);
    return { id, data: parseObjectResponse(data) };
  });
};

const parseStreamResponse = (reply: unknown): unknown => {
  if (!Array.isArray(reply)) return reply;
  const object: Record<string, unknown> = {};
  for (const stream of reply) {
    const [name, messages] = asArray(stream);
    object[String(name)] = parseMessageResponse(messages);
  }
  return object;
};

const toInt = (value: unknown): number => parseInt(String(value));

const addCommand: Record<string, (target: typeof Redis) => void> = {
  xgroup: (target) => target.Command.setReplyTransformer('xgroup', (reply: unknown) => reply),
  xadd: (target) => target.Command.setReplyTransformer('xadd', (reply: unknown) => reply),
  xread: (target) => target.Command.setReplyTransformer('xread', parseStreamResponse),
  xpending: (target) =>
    target.Command.setReplyTransformer('xpending', (reply: unknown) => {
      if (!Array.isArray(reply) || reply.length === 0) return [];
      if (reply.length === 4 && !isNaN(Number(reply[0])))
        return {
          count: toInt(reply[0]),
          minId: reply[1] as unknown,
          maxId: reply[2] as unknown,
          consumers: asArray(reply[3]).map((consumer) => {
            const [name, count] = asArray(consumer);
            return { name, count: toInt(count) };
          }),
        };
      return reply.map((message: unknown) => {
        const [id, consumerName, elapsedMilliseconds, deliveryCount] = asArray(message);
        return {
          id,
          consumerName,
          elapsedMilliseconds: toInt(elapsedMilliseconds),
          deliveryCount: toInt(deliveryCount),
        };
      });
    }),
  xreadgroup: (target) => target.Command.setReplyTransformer('xreadgroup', parseStreamResponse),
  xrange: (target) => target.Command.setReplyTransformer('xrange', parseMessageResponse),
  xrevrange: (target) => target.Command.setReplyTransformer('xrevrange', parseMessageResponse),
  xclaim: (target) => target.Command.setReplyTransformer('xclaim', parseMessageResponse),
  xinfo: (target) =>
    target.Command.setReplyTransformer('xinfo', (reply) =>
      parseObjectResponse(reply, (key, value) => {
        switch (key) {
          case 'first-entry':
          case 'last-entry': {
            if (!Array.isArray(value)) return value;
            const [id, data] = asArray(value);
            return { id, data: parseObjectResponse(data) };
          }
          default:
            return value;
        }
      }),
    ),
  xack: (target) => target.Command.setReplyTransformer('xack', toInt),
  xlen: (target) => target.Command.setReplyTransformer('xlen', toInt),
  xtrim: (target) => target.Command.setReplyTransformer('xtrim', toInt),
  xdel: (target) => target.Command.setReplyTransformer('xdel', toInt),
};

let isPrepared = false;

export default function prepareIoredis(): void {
  if (isPrepared) return;

  isPrepared = true;

  for (const [command, register] of Object.entries(addCommand)) {
    const builtin: { string: unknown; buffer: unknown } = Redis.prototype.createBuiltinCommand(command);
    Object.assign(Redis.prototype, { [command]: builtin.string, [command + 'Buffer']: builtin.buffer });
    register(Redis);
  }
}
