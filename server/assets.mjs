import { readFile, stat } from 'node:fs/promises';
import { extname, relative, resolve, sep } from 'node:path';

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function parseHeadersFile(text) {
  const headers = {};
  let root = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      root = line.trim() === '/*';
      continue;
    }
    if (!root) continue;
    const index = line.indexOf(':');
    if (index <= 0) continue;
    headers[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  }
  return headers;
}

/**
 * Minimal static file server matching the public/_headers and SPA fallback
 * behaviour of Cloudflare Workers Static Assets.
 */
export async function createAssets(distDir) {
  const root = resolve(distDir);
  let baseHeaders = {};
  try {
    baseHeaders = parseHeadersFile(await readFile(resolve(root, '_headers'), 'utf8'));
  } catch {
    try {
      baseHeaders = parseHeadersFile(await readFile(resolve(root, '..', 'public', '_headers'), 'utf8'));
    } catch {
      baseHeaders = {};
    }
  }

  async function fileResponse(filePath, pathname, extraHeaders = {}) {
    const data = await readFile(filePath);
    const ext = extname(filePath).toLowerCase();
    const headers = {
      'content-type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
      'cache-control':
        pathname.startsWith('/assets/')
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
      ...baseHeaders,
      ...extraHeaders,
    };
    return new Response(data, { status: 200, headers });
  }

  async function isFile(filePath) {
    try {
      return (await stat(filePath)).isFile();
    } catch {
      return false;
    }
  }

  return {
    async fetch(request) {
      const method = request.method.toUpperCase();
      if (method !== 'GET' && method !== 'HEAD') {
        return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
      }
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(request.url).pathname);
      } catch {
        return new Response('Bad request', { status: 400 });
      }
      if (pathname.includes('\0')) return new Response('Not found', { status: 404 });
      const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const candidate = resolve(root, rel);
      if (candidate !== root && !candidate.startsWith(root + sep)) {
        return new Response('Not found', { status: 404 });
      }
      if (rel.split('/').some((part) => part.startsWith('.'))) {
        return new Response('Not found', { status: 404 });
      }

      let response;
      if (await isFile(candidate)) {
        response = await fileResponse(candidate, pathname);
      } else if (!extname(rel)) {
        // SPA fallback (same as not_found_handling: single-page-application).
        const index = resolve(root, 'index.html');
        if (!(await isFile(index))) return new Response('dist/index.html not found', { status: 404 });
        response = await fileResponse(index, '/');
      } else {
        return new Response('Not found', { status: 404 });
      }
      if (method === 'HEAD') {
        return new Response(null, { status: response.status, headers: response.headers });
      }
      return response;
    },
  };
}
