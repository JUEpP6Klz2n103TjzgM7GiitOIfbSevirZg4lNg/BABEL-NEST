import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/**
 * Storage backing the standalone server.
 *
 * Durable Object storage values are structured-cloned in Cloudflare, so we
 * round-trip them through JSON. Keys are scoped by group id to preserve the
 * one-object-per-group isolation of the Workers implementation.
 */
export function openDatabase(filePath) {
  const file = resolve(filePath);
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS do_kv (
      group_id TEXT NOT NULL,
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (group_id, key)
    );
    CREATE TABLE IF NOT EXISTS short_kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const getOne = db.prepare('SELECT value FROM do_kv WHERE group_id = ? AND key = ?');
  const putOne = db.prepare(
    'INSERT INTO do_kv (group_id, key, value) VALUES (?, ?, ?) ON CONFLICT(group_id, key) DO UPDATE SET value = excluded.value',
  );
  const deleteOne = db.prepare('DELETE FROM do_kv WHERE group_id = ? AND key = ?');
  const deleteGroup = db.prepare('DELETE FROM do_kv WHERE group_id = ?');
  const kvGetOne = db.prepare('SELECT value FROM short_kv WHERE key = ?');
  const kvPutOne = db.prepare(
    'INSERT INTO short_kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  );
  const kvDeleteOne = db.prepare('DELETE FROM short_kv WHERE key = ?');

  return {
    get(groupId, key) {
      const row = getOne.get(groupId, key);
      if (!row) return undefined;
      return JSON.parse(row.value);
    },
    getMany(groupId, keys) {
      const out = new Map();
      for (const key of keys) {
        const row = getOne.get(groupId, key);
        if (row) out.set(key, JSON.parse(row.value));
      }
      return out;
    },
    put(groupId, key, value) {
      putOne.run(groupId, key, JSON.stringify(value === undefined ? null : value));
    },
    delete(groupId, key) {
      deleteOne.run(groupId, key);
    },
    deleteAll(groupId) {
      deleteGroup.run(groupId);
    },
    kvGet(key) {
      const row = kvGetOne.get(key);
      return row ? JSON.parse(row.value) : null;
    },
    kvPut(key, value) {
      kvPutOne.run(key, JSON.stringify(value));
    },
    kvDelete(key) {
      kvDeleteOne.run(key);
    },
    close() {
      db.close();
    },
  };
}
