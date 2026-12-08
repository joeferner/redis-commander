import { describe, expect, it } from 'vitest';
import { SessionStore, type SessionStorageLike } from './session';

function memoryStorage(initial: Record<string, string> = {}): SessionStorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      Reflect.deleteProperty(data, key);
    },
  };
}

const session = { headerName: 'X-Auth', tokens: { bearerToken: 'b1', queryToken: 'q1' } };

describe('SessionStore', () => {
  it('sends the bearer token in the header of the auth status', () => {
    const store = new SessionStore(memoryStorage());
    expect(store.headers()).toEqual({});
    store.set(session);
    expect(store.headers()).toEqual({ 'X-Auth': 'Bearer b1' });
  });

  it('keeps the session in the storage of the tab and notifies on changes', () => {
    const storage = memoryStorage();
    const store = new SessionStore(storage);
    let changes = 0;
    const unsubscribe = store.subscribe(() => changes++);
    store.set(session);
    expect(new SessionStore(storage).get()).toEqual(session);
    store.clear();
    store.clear();
    unsubscribe();
    store.set(session);
    expect(changes).toBe(2);
  });

  it('ignores a damaged stored session', () => {
    for (const raw of ['{', 'null', '{"headerName":"X-Auth"}', '{"headerName":1,"tokens":{}}']) {
      expect(new SessionStore(memoryStorage({ 'redisCommander.session': raw })).get()).toBeNull();
    }
  });

  it('works without storage', () => {
    const store = new SessionStore(undefined);
    store.set(session);
    expect(store.get()).toEqual(session);
  });
});
