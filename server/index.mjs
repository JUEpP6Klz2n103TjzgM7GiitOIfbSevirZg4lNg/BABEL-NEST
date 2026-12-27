import http from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker/index.js';
import { SHORTENER_CONFIG } from '../shortener.config.js';
import { createAssets } from './assets.mjs';
import { openDatabase } from './db.mjs';
import { createKvNamespace, createSyncNamespace } from './do.mjs';

const MAX_REQUEST_BYTES = 4_000_000;
const SKIP_REQUEST_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
]);

function toRequestHeaders(nodeHeaders) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeHeaders)) {
    if (value === undefined || SKIP_REQUEST_HEADERS.has(key.toLowerCase())) continue;
    headers.set(key, Array.isArray(value) ? value.join(', ') : String(value));
  }
  return headers;
}

async function readBody(nodeRequest) {
  const chunks = [];
  let total = 0;
  for await (const chunk of nodeRequest) {
    total += chunk.length;
    if (total > MAX_REQUEST_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function startServer(env = process.env) {
  const port = Number(env.PORT ?? 8788);
  const host = env.HOST ?? '0.0.0.0';
  const dataDir = resolve(env.DATA_DIR ?? './data');
  const distDir = resolve(env.DIST_DIR ?? './dist');
  const publicOrigin = (env.PUBLIC_ORIGIN ?? '').replace(/\/+$/, '');

  if (env.SHORTENER_ENABLED === 'true') {
    SHORTENER_CONFIG.enabled = true;
    SHORTENER_CONFIG.customDomain = env.SHORTENER_CUSTOM_DOMAIN ?? '';
    SHORTENER_CONFIG.instanceId = env.SHORTENER_INSTANCE_ID ?? '';
  }

  const db = openDatabase(resolve(dataDir, 'babel-nest.sqlite'));
  const workerEnv = {
    SYNC: createSyncNamespace(db),
    SHORTLINKS: createKvNamespace(db),
    ASSETS: await createAssets(distDir),
  };

  const server = http.createServer(async (req, res) => {
    try {
      const fallbackOrigin = publicOrigin || `http://${req.headers.host ?? `127.0.0.1:${port}`}`;
      const url = new URL(req.url ?? '/', fallbackOrigin);

      if (req.method === 'GET' && url.pathname === '/healthz') {
        res.writeHead(200, {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'no-store',
        });
        res.end('ok');
        return;
      }

      const method = (req.method ?? 'GET').toUpperCase();
      let body;
      if (method !== 'GET' && method !== 'HEAD') {
        body = await readBody(req);
        if (body === null) {
          res.writeHead(413, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ error: 'payload_too_large' }));
          return;
        }
      }

      const request = new Request(url, {
        method,
        headers: toRequestHeaders(req.headers),
        body: method === 'GET' || method === 'HEAD' ? undefined : body,
      });
      const response = await worker.fetch(request, workerEnv);
      res.statusCode = response.status;
      for (const [key, value] of response.headers) {
        if (key.toLowerCase() === 'set-cookie') continue;
        res.setHeader(key, value);
      }
      if (method === 'HEAD') {
        res.end();
        return;
      }
      const buffer = Buffer.from(await response.arrayBuffer());
      res.end(buffer);
    } catch (error) {
      console.error('[server] unhandled error', error);
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      }
      res.end(JSON.stringify({ error: 'internal_error' }));
    }
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, host, () => {
      server.off('error', rejectListen);
      resolveListen();
    });
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  console.log(`BABEL NEST standalone server listening on http://${host}:${actualPort}`);

  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
    // Give in-flight long-polls a moment, then force close connections.
    setTimeout(() => {
      server.closeAllConnections?.();
      db.close();
      process.exit(0);
    }, 1500).unref();
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return { server, db, port: actualPort, shutdown };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer().catch((error) => {
    console.error('[server] failed to start', error);
    process.exit(1);
  });
}
