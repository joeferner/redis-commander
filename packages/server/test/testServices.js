// Integration tests of the services in lib/services against Redis. The API tests cover them through the
// legacy routes; these tests check what the legacy routes do not show (all fields of stream entries,
// decimal scores, the key tree entries before they are formatted for jstree, ...).

import { describe, it, beforeAll, afterAll, beforeEach, expect } from 'vitest';
import { getTestRedis, flushTestDb, closeTestRedis, MARKER_KEY } from './helpers/redis.js';
import * as execService from '../build/lib/services/exec.js';
import * as hashService from '../build/lib/services/hash.js';
import * as keyService from '../build/lib/services/keys.js';
import * as listService from '../build/lib/services/list.js';
import * as setService from '../build/lib/services/set.js';
import * as streamService from '../build/lib/services/stream.js';
import * as stringService from '../build/lib/services/string.js';
import * as zsetService from '../build/lib/services/zset.js';

describe('services', function () {
  let redis;

  beforeAll(async function () {
    redis = await getTestRedis();
  });

  beforeEach(async function () {
    await flushTestDb();
  });

  afterAll(async function () {
    await closeTestRedis();
  });

  describe('keys', function () {
    it('groups keys into folders by the folding char, keys with type and size', async function () {
      await redis.set('a:x', '1');
      await redis.set('a:y', '1');
      await redis.rpush('b', 'one', 'two', 'three');
      await redis.set('c', 'value');
      const entries = await keyService.getKeyTree(redis, '[abc]*', '', ':');
      expect(entries.sort((x, y) => x.name.localeCompare(y.name))).to.deep.equal([
        { name: 'a:', folder: true, count: 2 },
        { name: 'b', folder: false, count: 0, type: 'list', size: 3 },
        { name: 'c', folder: false, count: 0, type: 'string' },
      ]);
    });

    it('lists the level below a prefix', async function () {
      await redis.set('a:x:1', '1');
      await redis.sadd('a:y', 'm');
      const entries = await keyService.getKeyTree(redis, 'a:*', 'a:', ':');
      expect(entries.sort((x, y) => x.name.localeCompare(y.name))).to.deep.equal([
        { name: 'x:', folder: true, count: 1 },
        { name: 'y', folder: false, count: 0, type: 'set', size: 1 },
      ]);
    });

    it('renames without replacing an existing key unless forced', async function () {
      await redis.set('old', '1');
      await redis.set('new', '2');
      expect(await keyService.renameKey(redis, 'old', 'new', false)).to.equal(false);
      expect(await redis.get('new')).to.equal('2');
      expect(await keyService.renameKey(redis, 'old', 'new', true)).to.equal(true);
      expect(await redis.get('new')).to.equal('1');
      expect(await redis.exists('old')).to.equal(0);
    });

    it('deletes all keys matching a pattern', async function () {
      for (let i = 0; i < 25; i++) await redis.set(`del:${i}`, '1');
      await redis.set('keep', '1');
      await keyService.deleteKeys(redis, 'del:*');
      expect((await redis.keys('*')).sort()).to.deep.equal(['keep', MARKER_KEY].sort());
    });

    it('reads type and TTL', async function () {
      await redis.set('k', 'v', 'EX', 100);
      expect(await keyService.getKeyType(redis, 'k')).to.equal('string');
      expect(await keyService.getKeyType(redis, 'missing')).to.equal('none');
      expect(await keyService.getKeyTTL(redis, 'k')).to.be.within(1, 100);
      expect(await keyService.getKeyTTL(redis, 'missing')).to.equal(-2);
    });
  });

  describe('string', function () {
    it('sets and gets values, null for missing keys', async function () {
      await stringService.setString(redis, 's', 'a&amp;b');
      expect(await stringService.getString(redis, 's')).to.equal('a&amp;b');
      expect(await stringService.getString(redis, 'missing')).to.equal(null);
    });
  });

  describe('list', function () {
    it('pages the list', async function () {
      await redis.rpush('l', 'a', 'b', 'c', 'd', 'e');
      expect(await listService.getListPage(redis, 'l', 1, 2)).to.deep.equal({ items: ['b', 'c'], length: 5 });
      expect(await listService.getListPage(redis, 'l', 4, 20)).to.deep.equal({ items: ['e'], length: 5 });
    });

    it('pushes at head and tail, sets and removes by index', async function () {
      await listService.pushListValue(redis, 'l', 'mid', 'tail');
      await listService.pushListValue(redis, 'l', 'first', 'head');
      await listService.pushListValue(redis, 'l', 'mid', 'tail');
      await listService.setListValue(redis, 'l', 0, 'start');
      // removes only the element at the index, not the other one with the same value
      await listService.removeListValue(redis, 'l', 1);
      expect(await redis.lrange('l', 0, -1)).to.deep.equal(['start', 'mid']);
    });
  });

  describe('set', function () {
    it('adds, replaces and removes members', async function () {
      await setService.addSetMember(redis, 's', 'a');
      await setService.addSetMember(redis, 's', 'b');
      await setService.replaceSetMember(redis, 's', 'a', 'c');
      await setService.replaceSetMember(redis, 's', 'b', 'b');
      expect((await setService.getSetMembers(redis, 's')).sort()).to.deep.equal(['b', 'c']);
      await setService.removeSetMember(redis, 's', 'b');
      expect(await setService.getSetMembers(redis, 's')).to.deep.equal(['c']);
    });
  });

  describe('zset', function () {
    it('pages by descending score and keeps decimal scores', async function () {
      await zsetService.addZSetMember(redis, 'z', 1.5, 'low');
      await zsetService.addZSetMember(redis, 'z', '2.25', 'high');
      await zsetService.addZSetMember(redis, 'z', 0, 'zero');
      expect(await zsetService.getZSetPage(redis, 'z', 0, 2)).to.deep.equal({
        items: [
          { value: 'high', score: '2.25' },
          { value: 'low', score: '1.5' },
        ],
        length: 3,
      });
    });

    it('replaces a member with a new score and keeps the old one if the score is invalid', async function () {
      await redis.zadd('z', 1, 'a');
      await zsetService.replaceZSetMember(redis, 'z', 'a', 'b', 5);
      expect(await redis.zrange('z', 0, -1, 'WITHSCORES')).to.deep.equal(['b', '5']);
      await expect(zsetService.replaceZSetMember(redis, 'z', 'b', 'c', 'no number')).rejects.toThrow();
      expect(await redis.zrange('z', 0, -1)).to.deep.equal(['b']);
      await zsetService.removeZSetMember(redis, 'z', 'b');
      expect(await redis.exists('z')).to.equal(0);
    });
  });

  describe('hash', function () {
    it('reads all fields, large values as null with maxFieldSize', async function () {
      await redis.hset('h', 'small', 'abc', 'large', 'x'.repeat(50));
      expect(await hashService.getHashFields(redis, 'h', 0)).to.deep.equal({ small: 'abc', large: 'x'.repeat(50) });
      expect(await hashService.getHashFields(redis, 'h', 10)).to.deep.equal({ small: 'abc', large: null });
      expect(await hashService.getHashField(redis, 'h', 'large')).to.equal('x'.repeat(50));
    });

    it('tells if a field was added, removes fields', async function () {
      expect(await hashService.setHashField(redis, 'h', 'f', '1')).to.equal(true);
      expect(await hashService.setHashField(redis, 'h', 'f', '2')).to.equal(false);
      await hashService.removeHashField(redis, 'h', 'f');
      expect(await redis.exists('h')).to.equal(0);
    });
  });

  describe('stream', function () {
    it('keeps all fields of an entry', async function () {
      await streamService.addStreamEntry(redis, 'st', '1-1', [
        ['a', '1'],
        ['b', '2'],
        ['a', '3'],
      ]);
      await streamService.addStreamEntry(redis, 'st', '2-1', [['c', '4']]);
      expect(await streamService.getStreamPage(redis, 'st', '-', 20)).to.deep.equal({
        entries: [
          {
            id: '1-1',
            fields: [
              ['a', '1'],
              ['b', '2'],
              ['a', '3'],
            ],
          },
          { id: '2-1', fields: [['c', '4']] },
        ],
        length: 2,
      });
      expect((await streamService.getStreamPage(redis, 'st', '2-0', 20)).entries.map((e) => e.id)).to.deep.equal([
        '2-1',
      ]);
    });

    it('removes entries', async function () {
      await streamService.addStreamEntry(redis, 'st', '1-1', [['a', '1']]);
      await streamService.addStreamEntry(redis, 'st', '*', [['b', '2']]);
      await streamService.removeStreamEntry(redis, 'st', '1-1');
      const page = await streamService.getStreamPage(redis, 'st', '-', 20);
      expect(page.length).to.equal(1);
      expect(page.entries[0].fields).to.deep.equal([['b', '2']]);
    });
  });

  describe('exec', function () {
    it('runs a command line with quoted arguments', async function () {
      expect(await execService.runCommand(redis, 'set "a b" "c d"', false)).to.equal('OK');
      expect(await execService.runCommand(redis, 'GET "a b"', false)).to.equal('c d');
    });

    it('refuses write commands in read-only mode, MULTI and MONITOR', async function () {
      // a plain client has no command list: the built-in list of read-only commands is used
      await expect(execService.runCommand(redis, 'set a b', true)).rejects.toThrow(execService.CommandRefusedError);
      expect(await execService.runCommand(redis, 'get a', true)).to.equal(null);
      await expect(execService.runCommand(redis, 'multi', false)).rejects.toThrow('Command multi not supported');
      await expect(execService.runCommand(redis, 'monitor', false)).rejects.toThrow('Command monitor not supported');
    });

    it('refuses writing subcommands and commands writing data with the built-in list', async function () {
      // a plain client has no command list: the built-in list of read-only commands is used
      const refused = [
        'bitop and dest src',
        'config set maxmemory 12345',
        'CONFIG REWRITE',
        'config',
        'config get requirepass',
        'CONFIG GET maxmemory',
        'debug object somekey',
        'debug segfault',
        'client kill 127.0.0.1:1',
        'client reply off',
        'cluster reset',
        'memory purge',
        'xreadgroup GROUP g c STREAMS s >',
        'subscribe ch',
        'quit',
        'auth x',
        'exec',
      ];
      for (const cmd of refused) {
        await expect(execService.runCommand(redis, cmd, true), cmd).rejects.toThrow('Command not read-only');
      }
      expect(await redis.exists('dest')).to.equal(0);
      expect(await execService.runCommand(redis, 'memory usage nokey', true)).to.equal(null);
      expect(await execService.runCommand(redis, 'client getname', true)).to.equal(null);
    });

    it('passes on errors of Redis', async function () {
      await expect(execService.runCommand(redis, 'nosuchcommand', false)).rejects.toThrow(/unknown command/i);
    });

    it('offers only read commands for autocomplete in read-only mode', function () {
      // entries are the command with its arguments, e.g. "GET key"
      const names = (readOnly) => execService.commandNames(readOnly).map((cmd) => cmd.split(' ')[0]);
      expect(names(true)).to.include('GET').and.not.include('SET');
      expect(names(false)).to.include('GET').and.include('SET');
    });
  });
});
