import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const ENCODER = new TextEncoder();

function b64url(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function sha256Bytes(text) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', ENCODER.encode(text)));
}

function startServer(dataDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server/index.mjs'], {
      cwd: ROOT,
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: '0',
        DATA_DIR: dataDir,
        DIST_DIR: DIST,
        PUBLIC_ORIGIN: '',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`server did not start:\n${stdout}\n${stderr}`));
    }, 10000);
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
      const match = /listening on http:\/\/[^:]+:(\d+)/.exec(stdout);
      if (match) {
        clearTimeout(timer);
        resolve({ child, port: Number(match[1]), getStderr: () => stderr });
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early (${code}):\n${stdout}\n${stderr}`));
    });
  });
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 4000).unref();
  });
}

async function groupFor(token) {
  return b64url(await sha256Bytes(token));
}

test('standalone server: static assets, sync API persistence, invite and delete', async () => {
  assert(existsSync(path.join(DIST, 'index.html')), 'run npm run build:web before test:server');
  const dataDir = mkdtempSync(path.join(tmpdir(), 'babel-nest-standalone-'));
  let server = await startServer(dataDir);
  try {
    const base = () => `http://127.0.0.1:${server.port}`;

    const health = await fetch(`${base()}/healthz`);
    assert.equal(health.status, 200);
    assert.equal(await health.text(), 'ok');

    const index = await fetch(`${base()}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type') ?? '', /text\/html/);
    assert.match(await index.text(), /<div id="app">/);
    assert.match(index.headers.get('content-security-policy') ?? '', /default-src 'self'/);

    // SPA fallback and path traversal protection.
    assert.equal((await fetch(`${base()}/bookmarks/anything`)).status, 200);
    assert.equal((await fetch(`${base()}/..%2fpackage.json`)).status, 404);
    assert.equal((await fetch(`${base()}/api/unknown`)).status, 404);

    const token = 'T'.repeat(24);
    const group = await groupFor(token);
    const auth = { Authorization: `Bearer ${token}` };
    const jsonHeaders = { ...auth, 'Content-Type': 'application/json', Origin: base() };

    const push = await fetch(`${base()}/api/sync/${group}/push`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ payload: 'YWJjZA' }),
    });
    assert.equal(push.status, 200);
    assert.deepEqual(await push.json(), { seq: 1 });

    const pull = await fetch(`${base()}/api/sync/${group}/pull?since=0`, { headers: auth });
    assert.equal(pull.status, 200);
    assert.deepEqual(await pull.json(), { updates: [{ seq: 1, payload: 'YWJjZA' }], seq: 1 });

    // Invite + enroll round-trip (same proof/verifier contract as the browser).
    const inviteId = b64url(crypto.getRandomValues(new Uint8Array(12)));
    const proof = b64url(await sha256Bytes('standalone-proof'));
    const verifier = b64url(await sha256Bytes(proof));
    const wrappedKey = 'W'.repeat(52);
    const invite = await fetch(`${base()}/api/sync/${group}/invite`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ inviteId, verifier, wrappedKey, ttlSeconds: 60 }),
    });
    assert.equal(invite.status, 200);
    const enroll = await fetch(`${base()}/api/sync/${group}/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base() },
      body: JSON.stringify({ inviteId, proof }),
    });
    assert.equal(enroll.status, 200);
    assert.deepEqual(await enroll.json(), { wrappedKey });
    const reused = await fetch(`${base()}/api/sync/${group}/enroll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: base() },
      body: JSON.stringify({ inviteId, proof }),
    });
    assert.equal(reused.status, 404);

    // Restart the server: data and group state survive via SQLite.
    await stopServer(server.child);
    server = await startServer(dataDir);
    const pullAfterRestart = await fetch(`${base()}/api/sync/${group}/pull?since=0`, { headers: auth });
    assert.equal(pullAfterRestart.status, 200);
    assert.deepEqual(await pullAfterRestart.json(), { updates: [{ seq: 1, payload: 'YWJjZA' }], seq: 1 });

    // Group data can only be deleted with the bearer token.
    assert.equal((await fetch(`${base()}/api/sync/${group}`, { method: 'DELETE' })).status, 401);
    const deleted = await fetch(`${base()}/api/sync/${group}`, { method: 'DELETE', headers: auth });
    assert.equal(deleted.status, 204);
    const emptied = await fetch(`${base()}/api/sync/${group}/pull?since=0`, { headers: auth });
    assert.deepEqual(await emptied.json(), { updates: [], seq: 0 });
  } finally {
    await stopServer(server.child);
    rmSync(dataDir, { recursive: true, force: true });
  }
});
