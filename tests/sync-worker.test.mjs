import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { SyncRoom } from '../worker/sync-room.js';

const BASE = 'https://neonmark.example';
const TOKEN = 'A'.repeat(24);
const TOKEN2 = 'B'.repeat(24);
const encoder = new TextEncoder();

function b64url(bytes) {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function groupFor(token) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(token));
  return b64url(new Uint8Array(digest));
}

const GROUP = await groupFor(TOKEN);

function makeRoom() {
  const storage = new Map();
  const ctx = {
    storage: {
      async get(key) {
        if (Array.isArray(key)) return new Map(key.map((k) => [k, storage.get(k)]));
        return storage.get(key);
      },
      async put(key, value) {
        storage.set(key, value);
      },
      async delete(key) {
        storage.delete(key);
      },
      async deleteAll() {
        storage.clear();
      },
    },
  };
  return { room: new SyncRoom(ctx, {}), storage };
}

function request(
  room,
  action,
  { method = 'GET', token = TOKEN, group = GROUP, body, query = '' } = {},
) {
  const url = `https://room.internal/api/sync/${group}/${action}${query}`;
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return room.fetch(
    new Request(url, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

test('group id is derived from the bearer token; nothing token-derived is stored at rest', async () => {
  const { room, storage } = makeRoom();
  const response = await request(room, 'push', { method: 'POST', body: { payload: 'YWJjZA' } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { seq: 1 });
  const stored = [...storage.keys(), ...storage.values()].join('|');
  assert.equal(stored.includes(TOKEN), false, 'raw bearer token must never be stored');
  assert.equal(storage.has('authHash'), false, 'no first-write auth state is stored');
  assert.equal(storage.get('seq'), 1);
  assert.equal(storage.get('u:000000000001:n'), '1');
  assert.equal(storage.get('u:000000000001:c00'), 'YWJjZA');
});

test('push/pull deliver ordered opaque payloads and reject a token for another group', async () => {
  const { room } = makeRoom();
  assert.equal((await request(room, 'push', { method: 'POST', body: { payload: 'cGF5bG9hZA' } })).status, 200);
  const pull1 = await request(room, 'pull', { query: '?since=0&wait=0' });
  assert.equal(pull1.status, 200);
  assert.deepEqual(await pull1.json(), {
    updates: [{ seq: 1, payload: 'cGF5bG9hZA' }],
    seq: 1,
  });

  // A wrong token cannot address the group and is indistinguishable from a missing group.
  assert.equal((await request(room, 'pull', { token: TOKEN2, query: '?since=0&wait=0' })).status, 404);
  assert.equal(
    (await request(room, 'push', { method: 'POST', token: TOKEN2, body: { payload: 'eA' } })).status,
    404,
  );

  assert.equal((await request(room, 'push', { method: 'POST', body: { payload: 'c2Vjb25k' } })).status, 200);
  const pull2 = await request(room, 'pull', { query: '?since=1&wait=0' });
  assert.deepEqual(await pull2.json(), {
    updates: [{ seq: 2, payload: 'c2Vjb25k' }],
    seq: 2,
  });
  const pull3 = await request(room, 'pull', { query: '?since=2&wait=0' });
  assert.deepEqual(await pull3.json(), { updates: [], seq: 2 });
});

test('long-poll wakes immediately when another device pushes an update', async () => {
  const { room } = makeRoom();
  assert.equal((await request(room, 'push', { method: 'POST', body: { payload: 'b25l' } })).status, 200);
  const pendingPull = request(room, 'pull', { query: '?since=1&wait=1' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  const push = await request(room, 'push', { method: 'POST', body: { payload: 'dHdv' } });
  assert.equal(push.status, 200);
  const response = await pendingPull;
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.seq, 2);
  assert.deepEqual(body.updates, [{ seq: 2, payload: 'dHdv' }]);
});

test('validates method, payload, cursor and token inputs', async () => {
  const { room } = makeRoom();
  assert.equal((await request(room, 'push')).status, 405);
  assert.equal((await request(room, 'pull', { method: 'POST' })).status, 405);
  assert.equal((await request(room, 'pull', { token: '', query: '?since=0' })).status, 401);
  assert.equal((await request(room, 'pull', { token: 'short', query: '?since=0' })).status, 401);
  assert.equal((await request(room, 'pull', { query: '?since=-1' })).status, 400);
  assert.equal((await request(room, 'pull', { query: '?since=abc' })).status, 400);
  assert.equal(
    (await request(room, 'push', { method: 'POST', body: { payload: '' } })).status,
    400,
  );
  assert.equal(
    (await request(room, 'push', { method: 'POST', body: { payload: 'not valid JSON!' } })).status,
    400,
  );
  assert.equal((await request(room, 'push', { method: 'POST', body: 'not-json' })).status, 400);
});

test('large payloads are chunked below the storage value limit and reassembled on pull', async () => {
  const { room, storage } = makeRoom();
  const payload = 'A'.repeat(130_000);
  const push = await request(room, 'push', { method: 'POST', body: { payload } });
  assert.equal(push.status, 200);
  assert.equal(storage.get('u:000000000001:n'), '3');
  for (const index of ['00', '01', '02']) {
    const chunk = storage.get(`u:000000000001:c${index}`);
    assert.equal(typeof chunk, 'string');
    assert.equal(chunk.length <= 60_000, true);
  }
  const pull = await request(room, 'pull', { query: '?since=0&wait=0' });
  const body = await pull.json();
  assert.equal(body.updates.length, 1);
  assert.equal(body.updates[0].payload, payload);
});

test('Worker enforces same-origin guard and routes /api/sync to the Durable Object', async () => {
  const crossOrigin = await worker.fetch(
    new Request(`${BASE}/api/sync/${GROUP}/pull?since=0`, {
      headers: { Origin: 'https://evil.example' },
    }),
    {},
  );
  assert.equal(crossOrigin.status, 403);
  const crossSite = await worker.fetch(
    new Request(`${BASE}/api/sync/${GROUP}/pull?since=0`, {
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    }),
    {},
  );
  assert.equal(crossSite.status, 403);
  assert.equal((await worker.fetch(new Request(`${BASE}/api/unknown`), {})).status, 404);

  let forwarded = null;
  const env = {
    SYNC: {
      idFromName: (name) => name,
      get: (name) => ({
        fetch: async (req) => {
          forwarded = { name, url: req.url };
          return Response.json({ ok: true });
        },
      }),
    },
  };
  const ok = await worker.fetch(
    new Request(`${BASE}/api/sync/${GROUP}/pull?since=3&wait=1`, {
      headers: { Origin: BASE, 'Sec-Fetch-Site': 'same-origin' },
    }),
    env,
  );
  assert.equal(ok.status, 200);
  assert.deepEqual(forwarded, {
    name: GROUP,
    url: `${BASE}/api/sync/${GROUP}/pull?since=3&wait=1`,
  });
});

test('one-time invite: OTP proof, attempt limit, single use and wrapped-key delivery', async () => {
  const { room, storage } = makeRoom();
  assert.equal((await request(room, 'push', { method: 'POST', body: { payload: 'cGF5bG9hZA' } })).status, 200);
  const inviteId = 'invite1234567890abcd';
  const rightProof = 'P'.repeat(43);
  const wrongProof = 'W'.repeat(43);
  const verifier = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(rightProof))));
  const wrappedKey = 'K'.repeat(96);
  const create = await request(room, 'invite', {
    method: 'POST',
    body: { inviteId, verifier, wrappedKey, ttlSeconds: 60 },
  });
  assert.equal(create.status, 200);
  assert.equal(typeof (await create.json()).expiresAt, 'number');
  const stored = JSON.stringify(storage.get('invite'));
  assert.equal(stored.includes(rightProof), false, 'proof itself is not stored');
  assert.equal(stored.includes(wrongProof), false);
  const status = await request(room, 'invite', { query: `?inviteId=${inviteId}` });
  assert.deepEqual(await status.json(), {
    active: true,
    expiresAt: storage.get('invite').expiresAt,
    attemptsRemaining: 5,
  });

  // Enroll needs no long-term group token, only the invite proof.
  const wrong1 = await request(room, 'enroll', {
    method: 'POST',
    token: '',
    body: { inviteId, proof: wrongProof },
  });
  assert.equal(wrong1.status, 403);
  assert.deepEqual(await wrong1.json(), { error: 'invalid_code', attemptsRemaining: 4 });
  for (let i = 0; i < 3; i += 1) {
    const r = await request(room, 'enroll', {
      method: 'POST',
      token: '',
      body: { inviteId, proof: wrongProof },
    });
    assert.equal(r.status, 403);
  }
  const locked = await request(room, 'enroll', {
    method: 'POST',
    token: '',
    body: { inviteId, proof: wrongProof },
  });
  assert.equal(locked.status, 429);
  assert.deepEqual(await locked.json(), { error: 'invite_locked' });
  assert.equal(storage.has('invite'), false, 'invite is destroyed after five wrong attempts');
  assert.equal(
    (
      await request(room, 'enroll', {
        method: 'POST',
        token: '',
        body: { inviteId, proof: rightProof },
      })
    ).status,
    404,
  );

  // A fresh invite succeeds exactly once with the right proof.
  const inviteId2 = 'invite2234567890abcd';
  const verifier2 = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(rightProof))));
  assert.equal(
    (
      await request(room, 'invite', {
        method: 'POST',
        body: { inviteId: inviteId2, verifier: verifier2, wrappedKey, ttlSeconds: 60 },
      })
    ).status,
    200,
  );
  const ok1 = await request(room, 'enroll', {
    method: 'POST',
    token: '',
    body: { inviteId: inviteId2, proof: rightProof },
  });
  assert.equal(ok1.status, 200);
  assert.deepEqual(await ok1.json(), { wrappedKey });
  assert.equal(storage.has('invite'), false, 'invite is consumed after success');
  assert.equal(
    (
      await request(room, 'enroll', {
        method: 'POST',
        token: '',
        body: { inviteId: inviteId2, proof: rightProof },
      })
    ).status,
    404,
  );
});

test('one-time invite: expiry status, validation and group auth', async () => {
  const { room, storage } = makeRoom();
  assert.equal((await request(room, 'push', { method: 'POST', body: { payload: 'cGF5bG9hZA' } })).status, 200);
  const inviteId = 'invite3234567890abcd';
  const proof = 'Q'.repeat(43);
  const verifier = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(proof))));
  const wrappedKey = 'K'.repeat(96);

  assert.equal((await request(room, 'invite', { token: TOKEN2, query: `?inviteId=${inviteId}` })).status, 404);
  assert.equal(
    (
      await request(room, 'invite', {
        method: 'POST',
        token: TOKEN2,
        body: { inviteId, verifier, wrappedKey, ttlSeconds: 60 },
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(room, 'invite', {
        method: 'POST',
        body: { inviteId, verifier, wrappedKey, ttlSeconds: 5 },
      })
    ).status,
    400,
    'TTL below 30 seconds is rejected',
  );
  assert.equal(
    (
      await request(room, 'invite', {
        method: 'POST',
        body: { inviteId, verifier, wrappedKey, ttlSeconds: 999999 },
      })
    ).status,
    400,
    'TTL above 24 hours is rejected',
  );
  assert.equal((await request(room, 'invite', { method: 'DELETE' })).status, 405);

  assert.equal(
    (
      await request(room, 'invite', {
        method: 'POST',
        body: { inviteId, verifier, wrappedKey, ttlSeconds: 60 },
      })
    ).status,
    200,
  );
  storage.get('invite').expiresAt = Date.now() - 1;
  const status = await request(room, 'invite', { query: `?inviteId=${inviteId}` });
  assert.deepEqual(await status.json(), { active: false, reason: 'expired' });
  assert.equal(storage.has('invite'), false, 'expired invite is removed on status check');

  // Expired invite also rejects enrollment and is removed.
  assert.equal(
    (
      await request(room, 'invite', {
        method: 'POST',
        body: { inviteId, verifier, wrappedKey, ttlSeconds: 60 },
      })
    ).status,
    200,
  );
  storage.get('invite').expiresAt = Date.now() - 1;
  const expired = await request(room, 'enroll', {
    method: 'POST',
    token: '',
    body: { inviteId, proof },
  });
  assert.equal(expired.status, 410);
  assert.deepEqual(await expired.json(), { error: 'invite_expired' });
  assert.equal(storage.has('invite'), false);
});

function makeKv() {
  const store = new Map();
  return {
    store,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

async function withShortenerConfig(overrides, fn) {
  const { SHORTENER_CONFIG } = await import('../shortener.config.js');
  const previous = { ...SHORTENER_CONFIG };
  Object.assign(SHORTENER_CONFIG, { enabled: false, customDomain: '', instanceId: '' }, overrides);
  try {
    return await fn();
  } finally {
    Object.assign(SHORTENER_CONFIG, previous);
  }
}

test('shortener: disabled by default on workers.dev; opt-in requires a custom domain', async () => {
  const { readFileSync } = await import('node:fs');
  const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
  assert.equal(config.observability.enabled, true);
  assert.equal(config.observability.logs.enabled, true);
  assert.equal(config.observability.logs.invocation_logs, false);
  assert.equal(Array.isArray(config.kv_namespaces), true);
  const kvBinding = config.kv_namespaces.find((entry) => entry.binding === 'SHORTLINKS');
  assert(kvBinding && /^[0-9a-f]{32}$/.test(kvBinding.id), 'SHORTLINKS KV namespace is configured');

  const { SHORTENER_CONFIG, isShortenerEnabled, resolveInstanceId } = await import('../shortener.config.js');
  assert.equal(SHORTENER_CONFIG.enabled, false, 'shortener is off by default');
  assert.equal(SHORTENER_CONFIG.customDomain, '');
  assert.equal(isShortenerEnabled('short.example.com'), false, 'disabled config rejects all hosts');
  assert.equal(
    isShortenerEnabled('short.example.com', { enabled: true, customDomain: 'https://short.example.com/path' }),
    true,
    'matching custom domain enables shortener',
  );
  assert.equal(
    isShortenerEnabled('other.example.com', { enabled: true, customDomain: 'short.example.com' }),
    false,
    'non-matching host is rejected even when enabled',
  );
  assert.equal(
    isShortenerEnabled('short.workers.dev', { enabled: true, customDomain: 'short.workers.dev' }),
    false,
    'workers.dev hosts are never eligible for shortener',
  );
  assert.equal(resolveInstanceId('neonmark.abc123.workers.dev'), 'neonmark');
  assert.equal(resolveInstanceId('127.0.0.1'), 'neonmark');
  assert.equal(resolveInstanceId('example.com', 'custom-id'), 'custom-id');
  assert.equal(resolveInstanceId('other.workers.dev'), 'other');

  const kv = makeKv();
  const env = { SHORTLINKS: kv };
  const post = await worker.fetch(
    new Request(`${BASE}/neonmark/s`, {
      method: 'POST',
      headers: { Origin: BASE, 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://ok.example/' }),
    }),
    env,
  );
  assert.equal(post.status, 404, 'worker rejects shortener requests while disabled');
  assert.equal((await worker.fetch(new Request(`${BASE}/neonmark/s/abcdefghjkm`), env)).status, 404);
  assert.equal(kv.store.size, 0);
});

test('shortener: on an opted-in custom domain, POST creates code, GET 302 redirects, DELETE revokes', async () => {
  await withShortenerConfig({ enabled: true, customDomain: 'neonmark.example' }, async () => {
    const kv = makeKv();
    const env = { SHORTLINKS: kv };
    const origin = { Origin: BASE, 'Sec-Fetch-Site': 'same-origin' };
    const target = 'https://destination.example/private/path?token=abc#frag';
    const create = await worker.fetch(
      new Request(`${BASE}/neonmark/s`, {
        method: 'POST',
        headers: { ...origin, 'content-type': 'application/json' },
        body: JSON.stringify({ url: target }),
      }),
      env,
    );
    assert.equal(create.status, 200);
    assert.equal(create.headers.get('cache-control'), 'no-store, max-age=0');
    assert.equal(create.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(create.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    const created = await create.json();
    assert(/^[0-9a-f]{48}$/.test(created.deleteToken), 'creation returns a per-link delete token');
    const match = /^\/neonmark\/s\/([a-hjkm-np-z2-9]{11})$/.exec(created.short);
    assert(match, 'short path uses 11 unambiguous characters');
    const code = match[1];
    for (const forbidden of ['0', '1', 'l', 'i', 'o', 'I', 'O']) {
      assert.equal(code.includes(forbidden), false, `code excludes confusing ${forbidden}`);
    }
    assert.equal(kv.store.get(`s:neonmark:${code}`), target);
    assert.equal(kv.store.has(`s:neonmark:${code}`), true);
    assert.equal(kv.store.has(`sd:neonmark:${code}`), true, 'only the delete-token hash is stored');
    assert.equal(kv.store.get(`sd:neonmark:${code}`).includes(created.deleteToken), false);

    const redirect = await worker.fetch(new Request(`${BASE}${created.short}`, { method: 'GET' }), env);
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), target);
    assert.equal(redirect.headers.get('cache-control'), 'no-store, max-age=0');
    assert.equal(redirect.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(redirect.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.equal(redirect.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(await redirect.text(), '');

    // Missing or wrong delete token: 204 without deleting (no code-existence oracle).
    const noToken = await worker.fetch(
      new Request(`${BASE}${created.short}`, { method: 'DELETE', headers: origin }),
      env,
    );
    assert.equal(noToken.status, 204);
    assert.equal(kv.store.get(`s:neonmark:${code}`), target);
    const wrongToken = await worker.fetch(
      new Request(`${BASE}${created.short}`, {
        method: 'DELETE',
        headers: { ...origin, 'x-delete-token': '0'.repeat(48) },
      }),
      env,
    );
    assert.equal(wrongToken.status, 204);
    assert.equal(kv.store.get(`s:neonmark:${code}`), target);

    const del = await worker.fetch(
      new Request(`${BASE}${created.short}`, {
        method: 'DELETE',
        headers: { ...origin, 'x-delete-token': created.deleteToken },
      }),
      env,
    );
    assert.equal(del.status, 204);
    assert.equal(kv.store.size, 0);
    const gone = await worker.fetch(new Request(`${BASE}${created.short}`, { method: 'GET' }), env);
    assert.equal(gone.status, 404);

    const otherHost = await worker.fetch(
      new Request('https://other.example/neonmark/s', {
        method: 'POST',
        headers: { Origin: 'https://other.example', 'content-type': 'application/json' },
        body: JSON.stringify({ url: 'https://ok.example/' }),
      }),
      env,
    );
    assert.equal(otherHost.status, 404, 'custom-domain shortener is not exposed on other hosts');
  });
});

test('shortener: rejects unsafe URLs, cross-origin writes, invalid paths and methods', async () => {
  await withShortenerConfig({ enabled: true, customDomain: 'neonmark.example' }, async () => {
    const kv = makeKv();
    const env = { SHORTLINKS: kv };
    const post = (body, headers = { Origin: BASE }) =>
      worker.fetch(
        new Request(`${BASE}/neonmark/s`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        }),
        env,
      );

    assert.equal((await post({ url: 'javascript:alert(1)' })).status, 400);
    assert.equal((await post({ url: 'data:text/html,x' })).status, 400);
    assert.equal((await post({ url: 'file:///etc/passwd' })).status, 400);
    assert.equal((await post({ url: 'https://user:pass@example.com/' })).status, 400);
    assert.equal((await post({ url: `https://example.com/${'a'.repeat(5000)}` })).status, 413);
    assert.equal((await post('not-json')).status, 400);
    assert.equal((await post({})).status, 400);
    assert.equal(kv.store.size, 0);

    // Cross-origin callers and header-less clients cannot mint or delete links.
    assert.equal((await post({ url: 'https://ok.example/' }, {})).status, 403, 'missing Origin and Sec-Fetch-Site rejected');
    assert.equal((await post({ url: 'https://ok.example/' }, { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post({ url: 'https://ok.example/' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await post({ url: 'https://ok.example/' }, { 'Sec-Fetch-Site': 'none' })).status, 403);
    assert.equal(kv.store.size, 0);
    const fake = 'abcdefghjkm';
    assert.equal(
      (
        await worker.fetch(
          new Request(`${BASE}/neonmark/s/${fake}`, { method: 'DELETE', headers: { Origin: 'https://evil.example' } }),
          env,
        )
      ).status,
      403,
    );

    assert.equal((await worker.fetch(new Request(`${BASE}/neonmark/s`), env)).status, 405);
    assert.equal((await worker.fetch(new Request(`${BASE}/wrong/s`), env)).status, 404);
    assert.equal((await worker.fetch(new Request(`${BASE}/neonmark/s/short`), env)).status, 404);
    assert.equal((await worker.fetch(new Request(`${BASE}/neonmark/s/00000000000`), env)).status, 404);
    assert.equal(
      (await worker.fetch(new Request(`${BASE}/neonmark/s/abcdefghjkm`, { method: 'PUT' }), env)).status,
      405,
    );
    assert.equal(
      (await worker.fetch(new Request(`${BASE}/neonmark/s`, { method: 'POST', body: '{"url":"https://ok.example"}' }), {})).status,
      503,
    );

    // Short paths are handled by the Worker, never by Static Assets.
    let assetsCalled = false;
    await worker.fetch(
      new Request(`${BASE}/neonmark/s/abcdefghjkm`),
      { SHORTLINKS: kv, ASSETS: { fetch: async () => { assetsCalled = true; return new Response('asset'); } } },
    );
    assert.equal(assetsCalled, false);
  });
});

test('authenticated group DELETE removes all encrypted sync data; wrong token/method rejected', async () => {
  const { room, storage } = makeRoom();
  assert.equal((await request(room, 'push', { method: 'POST', body: { payload: 'c2VjcmV0' } })).status, 200);
  assert(storage.size > 0, 'ciphertext stored before delete');

  const url = `https://room.internal/api/sync/${GROUP}`;
  const wrong = await room.fetch(
    new Request(url, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN2}` } }),
  );
  assert.equal(wrong.status, 404);
  assert(storage.size > 0, 'wrong token cannot delete data');

  const get = await room.fetch(
    new Request(url, { method: 'GET', headers: { authorization: `Bearer ${TOKEN}` } }),
  );
  assert.equal(get.status, 405);

  const del = await room.fetch(
    new Request(url, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN}` } }),
  );
  assert.equal(del.status, 204);
  assert.equal(storage.size, 0, 'all group storage removed');
  const pull = await request(room, 'pull', { query: '?since=0&wait=0' });
  assert.deepEqual(await pull.json(), { updates: [], seq: 0 });
});
