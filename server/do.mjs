import { SyncRoom } from '../worker/sync-room.js';

/**
 * In-process stand-in for the Cloudflare Durable Object namespace.
 *
 * One SyncRoom instance is kept per group so the in-memory waiter set and
 * exclusive queue behave like a single Durable Object. This assumes a single
 * Node process per database (documented in docs/SELF_HOSTING.md).
 */
export function createSyncNamespace(db) {
  const rooms = new Map();

  function roomFor(groupId) {
    let room = rooms.get(groupId);
    if (room) return room;
    const ctx = {
      storage: {
        get(key) {
          return Promise.resolve(Array.isArray(key) ? db.getMany(groupId, key) : db.get(groupId, key));
        },
        put(key, value) {
          db.put(groupId, key, value);
          return Promise.resolve();
        },
        delete(key) {
          db.delete(groupId, key);
          return Promise.resolve();
        },
        deleteAll() {
          db.deleteAll(groupId);
          return Promise.resolve();
        },
      },
    };
    room = new SyncRoom(ctx, {});
    rooms.set(groupId, room);
    return room;
  }

  return {
    idFromName(name) {
      return String(name);
    },
    get(id) {
      return {
        fetch(request) {
          return roomFor(String(id)).fetch(request);
        },
      };
    },
  };
}

export function createKvNamespace(db) {
  return {
    async get(key) {
      return db.kvGet(key);
    },
    async put(key, value) {
      db.kvPut(key, value);
    },
    async delete(key) {
      db.kvDelete(key);
    },
  };
}
