import { isShortenerEnabled, resolveInstanceId } from '../shortener.config.js';

const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const CODE_LENGTH = 11;
const MAX_BODY_CHARS = 5_000;
const MAX_URL_CHARS = 4_096;
const RANDOM_LIMIT = 256 - (256 % ALPHABET.length);
const PATH_RE = /^\/([A-Za-z0-9._-]+)\/s(?:\/(.*))?$/;
const CODE_CHARS = new Set(ALPHABET);

const BASE_HEADERS = {
  'cache-control': 'no-store, max-age=0',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};

function json(body, status, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...BASE_HEADERS,
      ...extra,
    },
  });
}

function empty(status, extra = {}) {
  return new Response(null, { status, headers: { ...BASE_HEADERS, ...extra } });
}

function notFound() {
  return new Response('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', ...BASE_HEADERS },
  });
}

function sameOriginCaller(request, url) {
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if (origin && origin !== url.origin) return false;
  if (site && site !== 'same-origin') return false;
  // Non-browser callers omit both headers; never treat their absence as same-origin.
  return origin === url.origin || site === 'same-origin';
}

async function hashToken(token) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function generateDeleteToken() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function validCode(code) {
  if (typeof code !== 'string' || code.length !== CODE_LENGTH) return false;
  for (const char of code) {
    if (!CODE_CHARS.has(char)) return false;
  }
  return true;
}

function validateTarget(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (value.length === 0 || value.length > MAX_URL_CHARS) return null;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return null;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname) return null;
  return parsed.href;
}

function generateCode() {
  let code = '';
  const bytes = new Uint8Array(16);
  while (code.length < CODE_LENGTH) {
    crypto.getRandomValues(bytes);
    for (let i = 0; i < bytes.length && code.length < CODE_LENGTH; i += 1) {
      if (bytes[i] < RANDOM_LIMIT) {
        code += ALPHABET[bytes[i] % ALPHABET.length];
      }
    }
  }
  return code;
}

function storageKey(instanceId, code) {
  return `s:${instanceId}:${code}`;
}

function deleteTokenKey(instanceId, code) {
  return `sd:${instanceId}:${code}`;
}

export function isShortenerPath(pathname) {
  return PATH_RE.test(pathname);
}

export async function handleShortener(request, env) {
  try {
    const url = new URL(request.url);
    if (!isShortenerEnabled(url.hostname)) return notFound();
    const match = PATH_RE.exec(url.pathname);
    if (!match) return notFound();

    const pathInstance = match[1];
    const code = match[2];
    const expectedInstance = resolveInstanceId(url.hostname);
    if (pathInstance !== expectedInstance) return notFound();

    const kv = env?.SHORTLINKS;
    if (!kv) return json({ error: 'shortener_not_configured' }, 503);

    // Collection endpoint: /{instance_id}/s
    if (code === undefined) {
      if (request.method !== 'POST') {
        return json({ error: 'method_not_allowed' }, 405, { allow: 'POST' });
      }
      if (!sameOriginCaller(request, url)) return json({ error: 'forbidden' }, 403);

      const raw = await request.text();
      if (raw.length > MAX_BODY_CHARS) return json({ error: 'payload_too_large' }, 413);
      let body;
      try {
        body = JSON.parse(raw);
      } catch {
        return json({ error: 'invalid_json' }, 400);
      }
      const target = validateTarget(body && body.url);
      if (!target) return json({ error: 'invalid_url' }, 400);

      for (let attempt = 0; attempt < 8; attempt += 1) {
        const candidate = generateCode();
        const key = storageKey(expectedInstance, candidate);
        const existing = await kv.get(key);
        if (existing === null || existing === undefined) {
          const deleteToken = generateDeleteToken();
          await kv.put(key, target);
          await kv.put(deleteTokenKey(expectedInstance, candidate), await hashToken(deleteToken));
          return json({ short: `/${expectedInstance}/s/${candidate}`, deleteToken }, 200);
        }
      }
      return json({ error: 'code_unavailable' }, 503);
    }

    // Item endpoint: /{instance_id}/s/{code}
    if (!validCode(code)) return notFound();

    if (request.method === 'GET') {
      const target = await kv.get(storageKey(expectedInstance, code));
      if (typeof target !== 'string') return notFound();
      const safeTarget = validateTarget(target);
      if (!safeTarget) return notFound();
      return empty(302, { location: safeTarget });
    }

    if (request.method === 'DELETE') {
      if (!sameOriginCaller(request, url)) return json({ error: 'forbidden' }, 403);
      // Deleting requires the per-link token issued at creation. Missing, wrong or
      // legacy links still return 204 so the endpoint does not reveal which codes exist.
      const token = request.headers.get('x-delete-token') ?? '';
      if (/^[0-9a-f]{48}$/.test(token)) {
        const expected = await kv.get(deleteTokenKey(expectedInstance, code));
        if (typeof expected === 'string' && safeEqual(await hashToken(token), expected)) {
          await kv.delete(deleteTokenKey(expectedInstance, code));
          await kv.delete(storageKey(expectedInstance, code));
        }
      }
      return empty(204);
    }

    return json({ error: 'method_not_allowed' }, 405, { allow: 'GET, DELETE' });
  } catch {
    // Never log destinations, codes or request URLs from the shortener path.
    return json({ error: 'internal_error' }, 500);
  }
}
