import { jsonResponse } from './http.js';

const ROOM_PATH_RE = /^\/api\/sync\/([A-Za-z0-9_-]{16,64})(?:\/(push|pull|invite|enroll))?$/;
const MAX_BODY_CHARS = 1_700_000;
const MAX_PAYLOAD_CHARS = 1_500_000;
const CHUNK_CHARS = 60_000;
const MAX_CHUNKS = Math.ceil(MAX_PAYLOAD_CHARS / CHUNK_CHARS);
const MAX_UPDATES = 100_000;
const PULL_BATCH = 100;
const MAX_PULL_CHARS = 1_500_000;
const WAIT_MS = 20_000;
const INVITE_KEY = 'invite';
const MAX_OTP_ATTEMPTS = 5;
const MIN_INVITE_TTL_SEC = 30;
const MAX_INVITE_TTL_SEC = 86_400;
const ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
const VERIFIER_RE = /^[A-Za-z0-9_-]{43}$/;
const WRAPPED_RE = /^[A-Za-z0-9_-]{40,512}$/;

const encoder = new TextEncoder();

function base64url(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function hashToken(token) {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))));
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function pad(value, width) {
  return String(value).padStart(width, '0');
}

function metaKey(seq) {
  return `u:${pad(seq, 12)}:n`;
}

function chunkKey(seq, index) {
  return `u:${pad(seq, 12)}:c${pad(index, 2)}`;
}

/**
 * One Durable Object per sync group.
 *
 * The group id is SHA-256(auth token). A caller proves knowledge of the token
 * by sending it as a bearer token; the object checks that its hash equals the
 * group id. Nothing derived from the token is stored at rest.
 *
 * Every update payload is end-to-end encrypted (AES-GCM) by the devices. This
 * object only persists and delivers opaque ciphertext records with
 * monotonically increasing sequence numbers so offline devices can replay
 * everything since their local cursor.
 *
 * Records are split into chunks below Cloudflare's per-value storage limit.
 * The sequence counter is advanced only after every chunk and the record
 * manifest are written, so readers never observe a partial update.
 */
export class SyncRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.waiters = new Set();
    this.chain = Promise.resolve();
  }

  exclusive(task) {
    const run = this.chain.then(task, task);
    this.chain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  notifyWaiters() {
    for (const notify of [...this.waiters]) notify();
  }

  async readUpdates(since) {
    const seq = Number(await this.ctx.storage.get('seq')) || 0;
    if (since >= seq) return { updates: [], seq };

    const end = Math.min(seq, since + PULL_BATCH);
    const metaKeys = [];
    for (let current = since + 1; current <= end; current += 1) metaKeys.push(metaKey(current));
    const manifests = await this.ctx.storage.get(metaKeys);

    const updates = [];
    let totalChars = 0;
    for (let current = since + 1; current <= end; current += 1) {
      const count = Number(manifests.get(metaKey(current)));
      if (!Number.isInteger(count) || count < 1 || count > MAX_CHUNKS) break;
      const keys = [];
      for (let index = 0; index < count; index += 1) keys.push(chunkKey(current, index));
      const chunks = await this.ctx.storage.get(keys);
      let payload = '';
      let complete = true;
      for (const key of keys) {
        const chunk = chunks.get(key);
        if (typeof chunk !== 'string') {
          complete = false;
          break;
        }
        payload += chunk;
      }
      if (!complete) break;
      if (updates.length > 0 && totalChars + payload.length > MAX_PULL_CHARS) break;
      updates.push({ seq: current, payload });
      totalChars += payload.length;
    }
    return { updates, seq };
  }

  async handleInvite(request, now) {
    if (request.method === 'GET') {
      const url = new URL(request.url);
      const inviteId = url.searchParams.get('inviteId') ?? '';
      if (!ID_RE.test(inviteId)) return jsonResponse({ error: 'invalid_invite_id' }, 400);
      const invite = await this.ctx.storage.get(INVITE_KEY);
      if (!invite || typeof invite !== 'object') return jsonResponse({ active: false, reason: 'none' }, 200);
      if (invite.id !== inviteId) return jsonResponse({ active: false, reason: 'replaced' }, 200);
      if (typeof invite.expiresAt !== 'number' || invite.expiresAt <= now) {
        await this.ctx.storage.delete(INVITE_KEY);
        return jsonResponse({ active: false, reason: 'expired' }, 200);
      }
      return jsonResponse(
        {
          active: true,
          expiresAt: invite.expiresAt,
          attemptsRemaining: Math.max(0, MAX_OTP_ATTEMPTS - (Number(invite.attempts) || 0)),
        },
        200,
      );
    }
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'method_not_allowed' }, 405, { Allow: 'GET, POST' });
    }
    const raw = await request.text();
    if (raw.length > 8_000) return jsonResponse({ error: 'payload_too_large' }, 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return jsonResponse({ error: 'invalid_json' }, 400);
    }
    const inviteId = body && typeof body.inviteId === 'string' ? body.inviteId : '';
    const verifier = body && typeof body.verifier === 'string' ? body.verifier : '';
    const wrappedKey = body && typeof body.wrappedKey === 'string' ? body.wrappedKey : '';
    const ttlSeconds = body && typeof body.ttlSeconds === 'number' ? body.ttlSeconds : NaN;
    if (
      !ID_RE.test(inviteId) ||
      !VERIFIER_RE.test(verifier) ||
      !WRAPPED_RE.test(wrappedKey) ||
      !Number.isInteger(ttlSeconds) ||
      ttlSeconds < MIN_INVITE_TTL_SEC ||
      ttlSeconds > MAX_INVITE_TTL_SEC
    ) {
      return jsonResponse({ error: 'invalid_invite' }, 400);
    }
    await this.exclusive(async () => {
      await this.ctx.storage.put(INVITE_KEY, {
        id: inviteId,
        verifier,
        wrappedKey,
        expiresAt: now + ttlSeconds * 1000,
        attempts: 0,
      });
    });
    return jsonResponse({ expiresAt: now + ttlSeconds * 1000, ttlSeconds }, 200);
  }

  async handleEnroll(request, now) {
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
    }
    const raw = await request.text();
    if (raw.length > 4_000) return jsonResponse({ error: 'payload_too_large' }, 413);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return jsonResponse({ error: 'invalid_json' }, 400);
    }
    const inviteId = body && typeof body.inviteId === 'string' ? body.inviteId : '';
    const proof = body && typeof body.proof === 'string' ? body.proof : '';
    if (!ID_RE.test(inviteId) || !/^[A-Za-z0-9_-]{43}$/.test(proof)) {
      return jsonResponse({ error: 'invalid_request' }, 400);
    }
    return this.exclusive(async () => {
      const invite = await this.ctx.storage.get(INVITE_KEY);
      if (!invite || typeof invite !== 'object' || invite.id !== inviteId) {
        return jsonResponse({ error: 'invite_invalid' }, 404);
      }
      if (typeof invite.expiresAt !== 'number' || invite.expiresAt <= now) {
        await this.ctx.storage.delete(INVITE_KEY);
        return jsonResponse({ error: 'invite_expired' }, 410);
      }
      const attempts = Number(invite.attempts) || 0;
      if (attempts >= MAX_OTP_ATTEMPTS) {
        await this.ctx.storage.delete(INVITE_KEY);
        return jsonResponse({ error: 'invite_locked' }, 429);
      }
      const proofHash = await hashToken(proof);
      if (!safeEqual(proofHash, invite.verifier)) {
        const nextAttempts = attempts + 1;
        if (nextAttempts >= MAX_OTP_ATTEMPTS) {
          await this.ctx.storage.delete(INVITE_KEY);
          return jsonResponse({ error: 'invite_locked' }, 429);
        }
        await this.ctx.storage.put(INVITE_KEY, { ...invite, attempts: nextAttempts });
        return jsonResponse(
          { error: 'invalid_code', attemptsRemaining: MAX_OTP_ATTEMPTS - nextAttempts },
          403,
        );
      }
      // One-time: consume before releasing the wrapped group key.
      await this.ctx.storage.delete(INVITE_KEY);
      return jsonResponse({ wrappedKey: invite.wrappedKey }, 200);
    });
  }

  async fetch(request) {
    try {
      const url = new URL(request.url);
      const match = ROOM_PATH_RE.exec(url.pathname);
      if (!match) return jsonResponse({ error: 'not_found' }, 404);
      const groupId = match[1];
      const action = match[2];
      const now = Date.now();

      // Enrolling a brand-new device proves possession of a one-time invite
      // proof instead of the long-term group bearer token.
      if (action === 'enroll') {
        return await this.handleEnroll(request, now);
      }

      const auth = request.headers.get('authorization') ?? '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!token || token.length < 16 || token.length > 256) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      if (!safeEqual(await hashToken(token), groupId)) {
        return jsonResponse({ error: 'not_found' }, 404);
      }

      if (!action) {
        if (request.method !== 'DELETE') {
          return jsonResponse({ error: 'method_not_allowed' }, 405, { Allow: 'DELETE' });
        }
        await this.exclusive(async () => {
          await this.ctx.storage.deleteAll();
        });
        this.notifyWaiters();
        return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
      }

      if (action === 'invite') {
        return await this.handleInvite(request, now);
      }

      if (action === 'push') {
        if (request.method !== 'POST') {
          return jsonResponse({ error: 'method_not_allowed' }, 405, { Allow: 'POST' });
        }
        const raw = await request.text();
        if (raw.length > MAX_BODY_CHARS) return jsonResponse({ error: 'payload_too_large' }, 413);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return jsonResponse({ error: 'invalid_json' }, 400);
        }
        const payload = body && typeof body.payload === 'string' ? body.payload : '';
        if (
          payload.length === 0 ||
          payload.length > MAX_PAYLOAD_CHARS ||
          !/^[A-Za-z0-9_-]+$/.test(payload)
        ) {
          return jsonResponse({ error: 'invalid_payload' }, 400);
        }
        const chunks = [];
        for (let offset = 0; offset < payload.length; offset += CHUNK_CHARS) {
          chunks.push(payload.slice(offset, offset + CHUNK_CHARS));
        }
        const result = await this.exclusive(async () => {
          const previous = Number(await this.ctx.storage.get('seq')) || 0;
          if (previous >= MAX_UPDATES) return { error: 'sync_full' };
          const seq = previous + 1;
          for (let index = 0; index < chunks.length; index += 1) {
            await this.ctx.storage.put(chunkKey(seq, index), chunks[index]);
          }
          await this.ctx.storage.put(metaKey(seq), String(chunks.length));
          await this.ctx.storage.put('seq', seq);
          return { seq };
        });
        if (result.error) return jsonResponse({ error: 'sync_full' }, 507);
        this.notifyWaiters();
        return jsonResponse({ seq: result.seq }, 200);
      }

      if (request.method !== 'GET') {
        return jsonResponse({ error: 'method_not_allowed' }, 405, { Allow: 'GET' });
      }
      const sinceRaw = url.searchParams.get('since') ?? '0';
      if (!/^\d{1,9}$/.test(sinceRaw)) return jsonResponse({ error: 'invalid_since' }, 400);
      const since = Number(sinceRaw);
      const wait = url.searchParams.get('wait') === '1';
      let result = await this.readUpdates(since);
      if (result.updates.length === 0 && wait && since >= result.seq) {
        await new Promise((resolve) => {
          let timer;
          const done = () => {
            clearTimeout(timer);
            this.waiters.delete(done);
            request.signal?.removeEventListener?.('abort', done);
            resolve();
          };
          timer = setTimeout(done, WAIT_MS);
          this.waiters.add(done);
          request.signal?.addEventListener?.('abort', done, { once: true });
        });
        result = await this.readUpdates(since);
      }
      return jsonResponse(result, 200);
    } catch (error) {
      console.error('[sync] Durable Object error', error);
      return jsonResponse({ error: 'sync_error' }, 500);
    }
  }
}
