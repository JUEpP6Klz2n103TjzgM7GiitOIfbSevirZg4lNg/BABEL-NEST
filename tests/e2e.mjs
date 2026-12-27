#!/usr/bin/env node
/**
 * BABEL NEST end-to-end verification.
 *
 * Covers, in order:
 *   Phase 1 — bookmark CRUD, reading list, validation, search/filter/sort, IndexedDB reload
 *   Phase 2 — Cloudflare Worker + Durable Object encrypted sync:
 *             sync code / QR join, E2EE ciphertext-only transport, CRDT union,
 *             real-time updates, reload auto-reconnect, one-device replay,
 *             offline outbox survival, explicit disconnect / rejoin
 *   Phase 3 — manifest, Service Worker precache, offline reload and offline mutation
 *   Budget  — built JS + Wasm (including SW runtime) <= 520,000 bytes
 *
 * By default this script starts `wrangler dev` itself (real Worker + DO locally).
 * Set E2E_BASE_URL to test an already running server (e.g. a deployed preview).
 * Optional env: E2E_SHOT_DIR=/tmp/neonmark-shots  (saves screenshots)
 */
import { chromium } from 'playwright';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeQR } from 'qr';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PORT = Number(process.env.E2E_PORT ?? 8788);
const BASE = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`;
const SHOT_DIR = process.env.E2E_SHOT_DIR ?? '';
const TMP = path.join(tmpdir(), 'neonmark-e2e');
const BUDGET_BYTES = 520_000;

let passed = 0;
let server = null;
const browsers = [];

function log(message) {
  console.log(message);
}

function ok(message) {
  passed += 1;
  console.log(`  ✓ ${message}`);
}

function assert(condition, message) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function assertEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`Assertion failed: ${message}\n    expected: ${e}\n    actual:   ${a}`);
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasCommand(command) {
  return spawnSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' }).status === 0;
}

async function shot(page, name) {
  if (!SHOT_DIR) return;
  mkdirSync(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), fullPage: false });
}

async function canReachBase() {
  try {
    const response = await fetch(BASE, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await canReachBase()) {
    log(`• Using existing server at ${BASE}`);
    return;
  }
  if (!existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('dist/index.html not found. Run "npm run build:web" (or "npm run build") first.');
  }
  const stateDir = path.join(TMP, 'wrangler-state');
  rmSync(stateDir, { recursive: true, force: true });
  let output = '';
  server = spawn(
    process.execPath,
    [
      path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js'),
      'dev',
      '--ip',
      '127.0.0.1',
      '--port',
      String(PORT),
      '--persist-to',
      stateDir,
    ],
    {
      cwd: ROOT,
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CI: '1',
        WRANGLER_SEND_METRICS: 'false',
        WRANGLER_HIDE_BANNER: 'true',
      },
    },
  );
  const collect = (chunk) => {
    output = `${output}${String(chunk)}`.slice(-8000);
  };
  server.stdout.on('data', collect);
  server.stderr.on('data', collect);
  for (let attempt = 0; attempt < 140; attempt += 1) {
    if (await canReachBase()) {
      log(`• Started wrangler dev (Worker + Durable Objects + static assets) at ${BASE}`);
      return;
    }
    if (server.exitCode !== null) throw new Error(`wrangler dev exited early:\n${output}`);
    await delay(250);
  }
  throw new Error(`wrangler dev did not start:\n${output}`);
}

function trackPage(page, label, errors) {
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`[${label}] console.error: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`[${label}] pageerror: ${error.message}`));
}

async function boot(page) {
  // Do not wait for networkidle: a configured device keeps a sync long-poll open.
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="bookmark-url"]', { timeout: 25_000 });
}

async function bookmarkTitles(page) {
  return (await page.locator('[data-testid="bookmark-item-title"]').allTextContents()).map((title) =>
    title.replace(/\s+/g, ' ').replace('↗', '').trim(),
  );
}

async function openBookmarkDetails(page) {
  const details = page.locator('[data-testid="bookmark-details"]');
  if (!(await details.evaluate((element) => element.open))) {
    await details.locator('summary').click();
  }
}

async function openReadingDetails(page) {
  const details = page.locator('[data-testid="reading-details"]');
  if (!(await details.evaluate((element) => element.open))) {
    await details.locator('summary').click();
  }
}

async function addBookmark(page, { url, title = '', tags = '' }) {
  const before = await page.locator('[data-testid="bookmark-item"]').count();
  await page.fill('[data-testid="bookmark-url"]', url);
  await openBookmarkDetails(page);
  await page.fill('[data-testid="bookmark-title"]', title);
  await page.fill('[data-testid="bookmark-tags"]', tags);
  await page.click('[data-testid="bookmark-submit"]');
  await page.waitForFunction(
    (expected) => document.querySelectorAll('[data-testid="bookmark-item"]').length >= expected,
    before + 1,
    { timeout: 5_000 },
  );
}

async function addReading(page, { url, title = '' }) {
  const before = await page.locator('[data-testid="reading-item"]').count();
  await page.fill('[data-testid="reading-url"]', url);
  await openReadingDetails(page);
  await page.fill('[data-testid="reading-title"]', title);
  await page.click('[data-testid="reading-submit"]');
  await page.waitForFunction(
    (expected) => document.querySelectorAll('[data-testid="reading-item"]').length >= expected,
    before + 1,
    { timeout: 5_000 },
  );
}

async function openDetails(page) {
  const details = page.locator('details.manual-box').first();
  if (!(await details.evaluate((element) => element.open))) {
    await details.locator('summary').click();
  }
}

// ---------------------------------------------------------------------------
// Budget
// ---------------------------------------------------------------------------

function testBudget() {
  log('\n[0/5] Bundle budget (JS + Wasm)');
  const assetsDir = path.join(DIST, 'assets');
  assert(existsSync(assetsDir), 'dist/assets exists (run build first)');
  const assetFiles = readdirSync(assetsDir);
  const assetJs = assetFiles.filter((name) => name.endsWith('.js'));
  const assetWasm = assetFiles.filter((name) => name.endsWith('.wasm'));
  const sum = (dir, files) => files.reduce((total, name) => total + statSync(path.join(dir, name)).size, 0);
  const jsBytes = sum(assetsDir, assetJs);
  const wasmBytes = sum(assetsDir, assetWasm);
  const swFiles = ['sw.js', ...readdirSync(DIST).filter((name) => /^workbox-.*\.js$/.test(name))].filter((name) =>
    existsSync(path.join(DIST, name)),
  );
  const swBytes = sum(DIST, swFiles);
  log(`  assets JS: ${jsBytes.toLocaleString()} B, Wasm: ${wasmBytes.toLocaleString()} B, SW runtime: ${swBytes.toLocaleString()} B`);
  ok(`JS + Wasm = ${(jsBytes + wasmBytes).toLocaleString()} bytes (limit ${BUDGET_BYTES.toLocaleString()})`);
  assert(jsBytes + wasmBytes <= BUDGET_BYTES, 'assets JS+Wasm within 520 KB');
  assert(jsBytes + wasmBytes + swBytes <= BUDGET_BYTES, 'JS+Wasm+SW runtime within 520 KB');
  ok(`Including Service Worker runtime = ${(jsBytes + wasmBytes + swBytes).toLocaleString()} bytes (<= ${BUDGET_BYTES.toLocaleString()})`);
}

// ---------------------------------------------------------------------------
// Phase 1: CRUD + reading list + persistence
// ---------------------------------------------------------------------------

async function testPhase1(browser) {
  log('\n[1/5] Phase 1 — MVP: CRUD, reading list, IndexedDB');
  const errors = [];
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await context.newPage();
  trackPage(page, 'phase1', errors);
  await boot(page);

  assertEqual(await page.locator('.stat-value').allTextContents(), ['00', '00', '00', '00'], 'initial stats are zero');
  // Clipboard paste button (useful on iOS where share-target is unavailable).
  await page.evaluate(() => navigator.clipboard.writeText('https://clip.example/from-board'));
  await page.click('[data-testid="bookmark-paste"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="bookmark-url"]')?.value === 'https://clip.example/from-board');
  assertEqual(await page.inputValue('[data-testid="bookmark-url"]'), 'https://clip.example/from-board', 'clipboard paste fills the bookmark URL');
  await page.fill('[data-testid="bookmark-url"]', '');
  ok('clipboard paste button fills the URL field');
  await shot(page, '01-bookmarks-empty');
  ok('app boots: Rust/Wasm core + IndexedDB restore');

  // --- validation is performed by the Rust core -----------------------------
  await page.fill('[data-testid="bookmark-url"]', 'javascript:alert(1)');
  await openBookmarkDetails(page);
  await page.fill('[data-testid="bookmark-title"]', 'XSS attempt');
  await page.click('[data-testid="bookmark-submit"]');
  await page.waitForSelector('[data-testid="bookmark-form-error"]');
  assert(
    (await page.textContent('[data-testid="bookmark-form-error"]')).includes('http://'),
    'javascript: URL is rejected with a helpful message',
  );
  await page.fill('[data-testid="bookmark-url"]', '');
  await page.click('[data-testid="bookmark-submit"]');
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="bookmark-form-error"]')?.textContent?.includes('URLを入力'),
  );
  assertEqual(await page.locator('[data-testid="bookmark-item"]').count(), 0, 'invalid submits add nothing');
  ok('Rust/Wasm rejects javascript:, empty and malformed URLs');

  // --- add + normalization ---------------------------------------------------
  await page.fill('[data-testid="bookmark-url"]', 'example.com/article');
  await openBookmarkDetails(page);
  await page.fill('[data-testid="bookmark-title"]', '  Example   Article  ');
  await page.fill('[data-testid="bookmark-tags"]', 'Rust, #Wasm, rust, web dev');
  await page.click('[data-testid="bookmark-submit"]');
  await page.waitForSelector('[data-testid="bookmark-item"]');
  let first = page.locator('[data-testid="bookmark-item"]').first();
  assertEqual((await first.locator('[data-testid="bookmark-item-title"]').textContent()).replace(/\s+/g, ' ').replace('↗', '').trim(), 'Example Article', 'title trimmed/collapsed');
  assertEqual(await first.locator('.row-url').count(), 0, 'URL is hidden by default');
  await first.locator('[data-testid="bookmark-edit"]').click();
  assert((await page.inputValue('[data-testid="bookmark-edit-url"]')).includes('example.com/article'), 'bare domain normalized to https URL (shown in edit)');
  await page.locator('.edit-buttons button[type="button"]').click();
  first = page.locator('[data-testid="bookmark-item"]').first();
  assertEqual(await first.locator('.tag').allTextContents(), ['rust', 'wasm', 'web-dev'], 'tags lowercased, deduped, spaces hyphenated');
  assert((await first.locator('.row-date').textContent()).includes('ADDED'), 'created timestamp is shown');
  assertEqual(await page.locator('[data-testid="stat-bookmarks"]').textContent(), '01', 'bookmark stat incremented');
  assertEqual(await page.locator('[data-testid="stat-tags"]').textContent(), '03', 'unique tag stat');
  ok('bookmark create + URL/title/tag normalization + timestamp');

  await addBookmark(page, { url: 'https://Svelte.dev/docs', title: '', tags: '' });
  const titlesNewest = await bookmarkTitles(page);
  assert(titlesNewest[0].includes('svelte.dev'), 'empty title falls back to the hostname');
  assert(titlesNewest[1].includes('Example Article'), 'newest-first default order');
  assertEqual((await page.locator('[data-testid="stat-bookmarks"]').textContent()), '02', 'second bookmark counted');
  ok('second bookmark, default title from host, newest-first ordering');

  // --- search / tag filter / sort -------------------------------------------
  await page.fill('[data-testid="bookmark-search"]', 'wasm');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 1);
  assert((await bookmarkTitles(page))[0].includes('Example Article'), 'search matches tags');
  await page.fill('[data-testid="bookmark-search"]', 'does-not-exist');
  await page.waitForSelector('[data-testid="bookmark-empty"]');
  assert((await page.textContent('[data-testid="bookmark-empty"]')).includes('一致するブックマークがありません'), 'empty search state');
  await page.fill('[data-testid="bookmark-search"]', '');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 2);
  await page.locator('[data-testid="tag-chip"]', { hasText: 'web-dev' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 1);
  assert((await bookmarkTitles(page))[0].includes('Example Article'), 'tag filter narrows results');
  await page.locator('.chip', { hasText: 'すべて' }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 2);
  await page.click('[data-testid="tag-chip-untagged"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 1);
  assert((await bookmarkTitles(page))[0].includes('svelte.dev'), 'tagless filter finds untagged bookmarks');
  await page.locator('.chip', { hasText: 'すべて' }).first().click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 2);
  await page.selectOption('[data-testid="bookmark-sort"]', 'oldest');
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="bookmark-item-title"]')?.textContent?.includes('Example Article'),
  );
  await page.selectOption('[data-testid="bookmark-sort"]', 'title');
  await page.waitForFunction(() =>
    document.querySelector('[data-testid="bookmark-item-title"]')?.textContent?.includes('Example Article'),
  );
  await page.selectOption('[data-testid="bookmark-sort"]', 'newest');
  ok('search, tag filter and sort modes');

  // --- edit + validation + cancel -------------------------------------------
  const editedRow = page.locator('[data-testid="bookmark-item"]', { hasText: 'Example Article' });
  await editedRow.locator('[data-testid="bookmark-edit"]').click();
  await page.fill('[data-testid="bookmark-edit-title"]', 'Edited Bookmark');
  await page.fill('[data-testid="bookmark-edit-url"]', 'https://example.org/edited?x=1');
  await page.fill('[data-testid="bookmark-edit-tags"]', 'alpha, beta');
  await page.click('[data-testid="bookmark-edit-save"]');
  await page.waitForSelector('[data-testid="bookmark-item"]:has-text("Edited Bookmark")');
  const editedRowAfter = page.locator('[data-testid="bookmark-item"]', { hasText: 'Edited Bookmark' });
  assertEqual(await editedRowAfter.locator('.row-url').count(), 0, 'URL stays hidden after edit');
  await editedRowAfter.locator('[data-testid="bookmark-edit"]').click();
  assert((await page.inputValue('[data-testid="bookmark-edit-url"]')).includes('example.org/edited?x=1'), 'URL updated (shown in edit)');
  await page.locator('.edit-buttons button[type="button"]').click();
  assertEqual(await editedRowAfter.locator('.tag').allTextContents(), ['alpha', 'beta'], 'tags updated');
  assertEqual(await page.locator('[data-testid="stat-tags"]').textContent(), '02', 'tags recomputed after edit');
  ok('edit bookmark updates URL/title/tags and keeps unique tag stats');

  await editedRowAfter.locator('[data-testid="bookmark-edit"]').click();
  await page.fill('[data-testid="bookmark-edit-url"]', 'ftp://invalid.example');
  await page.click('[data-testid="bookmark-edit-save"]');
  await page.waitForSelector('[data-testid="bookmark-edit-error"]');
  assert((await page.textContent('[data-testid="bookmark-edit-error"]')).includes('http://'), 'invalid edit is rejected inline');
  await page.fill('[data-testid="bookmark-edit-url"]', 'https://example.org/never-saved');
  await page.locator('[data-testid="bookmark-edit-url"]').press('Escape');
  await page.waitForFunction(() => !document.querySelector('[data-testid="bookmark-edit-error"]'));
  await page.locator('[data-testid="bookmark-item"]', { hasText: 'Edited Bookmark' }).locator('[data-testid="bookmark-edit"]').click();
  assert((await page.inputValue('[data-testid="bookmark-edit-url"]')).includes('/edited?x=1'), 'Escape cancels edit without changes');
  await page.locator('.edit-buttons button[type="button"]').click();
  ok('invalid edit rejected and Escape cancels editing');

  await addBookmark(page, { url: 'https://rust-lang.org/', title: 'Rust Language', tags: 'rust' });
  const rustRow = page.locator('[data-testid="bookmark-item"]', { hasText: 'Rust Language' });
  await rustRow.locator('[data-testid="bookmark-delete"]').click();
  assert((await rustRow.locator('[data-testid="bookmark-delete"]').textContent()).includes('削除する'), 'delete asks for confirmation');
  await rustRow.locator('[data-testid="bookmark-delete"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 2);
  assert(!(await bookmarkTitles(page)).some((title) => title.includes('Rust Language')), 'confirmed delete removes bookmark');
  ok('two-step delete confirmation removes a bookmark');

  // --- reading list ----------------------------------------------------------
  await page.click('[data-testid="tab-reading"]');
  await page.waitForSelector('[data-testid="reading-url"]');
  assertEqual(await page.getAttribute('#panel-bookmarks', 'hidden'), '', 'bookmark panel hidden while reading tab active');
  await addReading(page, { url: 'https://longread.example.com/essay', title: 'Long Essay' });
  assertEqual(await page.locator('[data-testid="stat-unread"]').textContent(), '01', 'reading item added as unread');
  assert((await page.locator('[data-testid="reading-item"]').first().textContent()).includes('Long Essay'), 'reading title rendered');

  await page.click('[data-testid="tab-bookmarks"]');
  const editedBookmark = page.locator('[data-testid="bookmark-item"]', { hasText: 'Edited Bookmark' });
  await editedBookmark.locator('[data-testid="bookmark-add-reading"]').click();
  await page.click('[data-testid="tab-reading"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-item"]').length === 2);
  assertEqual(await page.locator('[data-testid="stat-unread"]').textContent(), '02', 'bookmark added to reading list');
  await page.click('[data-testid="tab-bookmarks"]');
  await page.locator('[data-testid="bookmark-item"]', { hasText: 'Edited Bookmark' }).locator('[data-testid="bookmark-add-reading"]').click();
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.toast-message')].some((element) => element.textContent?.includes('すでにリーディングリストにあります')),
  );
  await page.click('[data-testid="tab-reading"]');
  assertEqual(await page.locator('[data-testid="reading-item"]').count(), 2, 'duplicate bookmark-to-reading add is prevented');
  ok('reading list add (form + bookmark action), duplicate prevention');

  // complete via the action button
  const essayRow = page.locator('[data-testid="reading-item"]', { hasText: 'Long Essay' });
  await essayRow.locator('[data-testid="reading-action-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="stat-done"]')?.textContent === '01');
  assert((await page.locator('[data-testid="reading-item"]', { hasText: 'Long Essay' }).innerText()).includes('未読に戻す'), 'completed item shows unread action');
  const readingShareXs = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="reading-item"]')].map((row) =>
      Math.round(row.querySelector('[data-testid="reading-share"]')?.getBoundingClientRect().x ?? -1),
    ),
  );
  assertEqual(new Set(readingShareXs).size, 1, 'share buttons stay aligned across unread and completed rows');
  await page.click('[data-testid="reading-filter-done"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-item"]').length === 1);
  assert((await page.locator('[data-testid="reading-item-title"]').textContent()).includes('Long Essay'), 'COMPLETED filter shows only finished items');
  ok('reading item completion + COMPLETED filter');

  // reopen
  await page.locator('[data-testid="reading-action-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="stat-done"]')?.textContent === '00');
  await page.waitForSelector('[data-testid="reading-empty"]');
  await page.click('[data-testid="reading-filter-all"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-item"]').length === 2);
  assertEqual(await page.locator('[data-testid="stat-unread"]').textContent(), '02', 'reopened item returns to unread');
  ok('reopen returns item to TO READ');

  // complete Edited Bookmark item and delete it
  const editedReadingRow = page.locator('[data-testid="reading-item"]', { hasText: 'Edited Bookmark' });
  await editedReadingRow.locator('[data-testid="reading-action-toggle"]').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="stat-done"]')?.textContent === '01');
  await shot(page, '02-reading-list');
  await page.locator('[data-testid="reading-item"]', { hasText: 'Edited Bookmark' }).locator('[data-testid="reading-delete"]').click();
  await page.locator('[data-testid="reading-item"]', { hasText: 'Edited Bookmark' }).locator('[data-testid="reading-delete"]').click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-item"]').length === 1);
  assertEqual(await page.locator('[data-testid="stat-unread"]').textContent(), '01', 'reading stats after complete + delete');
  assertEqual(await page.locator('[data-testid="stat-done"]').textContent(), '00', 'done stat after delete');
  ok('reading item complete + delete with confirmation');

  // --- persistence across reload --------------------------------------------
  await page.click('[data-testid="tab-bookmarks"]');
  await page.waitForTimeout(500);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="bookmark-item"]');
  assertEqual(await page.locator('[data-testid="bookmark-item"]').count(), 2, 'bookmarks restored after reload');
  const restoredTitles = await bookmarkTitles(page);
  assert(restoredTitles.some((title) => title.includes('Edited Bookmark')), 'edited bookmark persisted');
  assert(restoredTitles.some((title) => title.includes('svelte.dev')), 'second bookmark persisted');
  assert(!restoredTitles.some((title) => title.includes('Rust Language')), 'deleted bookmark stays deleted after reload');
  assertEqual(await page.locator('.stat-value').allTextContents(), ['02', '01', '00', '02'], 'stats restored after reload');
  assertEqual(await page.locator('[data-testid="tag-chip"]').allTextContents().then((items) => items.map((item) => item.split(' ')[0])), ['#alpha', '#beta'], 'tags restored; deleted tags removed');
  ok('IndexedDB persistence: bookmarks, reading list, deletes and tags survive reload');

  assertEqual(errors, [], 'no console/page errors in Phase 1');
  await context.close();
}

// ---------------------------------------------------------------------------
// Phase 2: encrypted Cloudflare DO sync + offline replay
// ---------------------------------------------------------------------------

function makeFakeCameraVideo(code) {
  mkdirSync(TMP, { recursive: true });
  const svgPath = path.join(TMP, 'sync-qr.svg');
  const pngPath = path.join(TMP, 'sync-qr.png');
  const y4mPath = path.join(TMP, 'sync-qr.y4m');
  writeFileSync(svgPath, encodeQR(code, 'svg', { ecc: 'low', border: 4, scale: 8 }));
  execFileSync('rsvg-convert', ['-w', '420', '-h', '420', svgPath, '-o', pngPath]);
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'color=c=0x303030:s=640x480:r=15',
    '-loop', '1', '-i', pngPath,
    '-filter_complex', '[0:v][1:v]overlay=(W-w)/2:(H-h)/2:format=auto',
    '-t', '10', '-r', '15', '-pix_fmt', 'yuv420p', '-f', 'yuv4mpegpipe', y4mPath,
  ]);
  return y4mPath;
}

async function waitForSynced(page, timeout = 20_000) {
  await page.waitForFunction(
    () => {
      const trigger = document.querySelector('[data-testid="open-sync"]');
      return (
        trigger?.getAttribute('data-sync-key') === 'set' &&
        trigger?.getAttribute('data-sync-status') === 'online' &&
        trigger?.getAttribute('data-sync-pending') === '0'
      );
    },
    null,
    { timeout },
  );
}

async function waitForBookmark(page, title, timeout = 10_000) {
  await page.waitForFunction(
    (expected) =>
      [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((element) =>
        element.textContent?.includes(expected),
      ),
    title,
    { timeout },
  );
}

async function bookmarkCount(page) {
  return page.locator('[data-testid="bookmark-item"]').count();
}

async function assertStats(page, expected, message) {
  await page.waitForFunction(
    (values) => JSON.stringify([...document.querySelectorAll('.stat-value')].map((el) => el.textContent)) === JSON.stringify(values),
    expected,
    { timeout: 10_000 },
  );
  assertEqual(await page.locator('.stat-value').allTextContents(), expected, message);
}

async function testPhase2(browser, cameraAvailable) {
  log(`\n[2/5] Phase 2 — E2EE Cloudflare DO sync (${cameraAvailable ? 'camera QR / deep-link join' : 'deep-link join'}) + offline replay`);
  const errors = [];
  const syncRequests = [];
  let browserB = browser;
  let B = null;

  function watch(page, label) {
    trackPage(page, label, errors);
    page.on('request', (request) => {
      let url;
      try {
        url = new URL(request.url());
      } catch {
        return;
      }
      if (!url.pathname.startsWith('/api/')) return;
      let body = null;
      try {
        body = request.postData();
      } catch {
        body = null;
      }
      let headers = {};
      try {
        headers = request.headers();
      } catch {
        headers = {};
      }
      syncRequests.push({ label, path: url.pathname, method: request.method(), headers, body });
    });
  }

  // Device A ---------------------------------------------------------------
  const contextA = await browser.newContext({ viewport: { width: 1280, height: 1000 }, serviceWorkers: 'block' });
  let A = await contextA.newPage();
  watch(A, 'peerA');
  await boot(A);
  await addBookmark(A, { url: 'alpha.example.com/one', title: 'Alpha Bookmark', tags: 'alpha, shared' });
  await A.click('[data-testid="tab-reading"]');
  await addReading(A, { url: 'https://alpha.example.com/essay', title: 'A Essay' });
  await A.locator('[data-testid="reading-item"]', { hasText: 'A Essay' }).locator('[data-testid="reading-action-toggle"]').click();
  await A.waitForFunction(() => document.querySelector('[data-testid="stat-done"]')?.textContent === '01');
  await A.click('[data-testid="tab-bookmarks"]');
  await A.click('[data-testid="open-sync"]');
  await A.waitForSelector('[data-testid="sync-create"]');

  // Manual join input accepts only one-time invite links.
  await A.fill('[data-testid="sync-join-input"]', 'not-a-valid-code');
  await A.click('[data-testid="sync-join-submit"]');
  await A.waitForSelector('[data-testid="sync-setup-error"]');
  assert((await A.locator('[data-testid="sync-setup-error"]').innerText()).includes('招待リンク'), 'invalid invite link is rejected');
  await A.fill('[data-testid="sync-join-input"]', '');
  ok('sync setup rejects malformed invite links before touching the network');

  // Create a persistent encrypted sync group. The long-term sync key never
  // appears in the one-time invite link.
  await A.click('[data-testid="sync-create"]');
  await A.waitForSelector('[data-testid="sync-status"][data-status="online"]', { timeout: 15_000 });

  // For the first invite only, shorten the client-side expiry so the E2E can
  // observe automatic URL/OTP rotation without waiting a full minute.
  let shortenFirstInvite = true;
  await A.route('**/api/sync/*/invite*', async (route) => {
    if (route.request().method() !== 'POST' || !shortenFirstInvite) {
      await route.continue();
      return;
    }
    shortenFirstInvite = false;
    const response = await route.fetch();
    if (!response.ok()) {
      await route.fulfill({ response });
      return;
    }
    const json = await response.json();
    json.expiresAt = Date.now() + 6_000;
    await route.fulfill({ response, json });
  });
  await A.click('[data-testid="sync-invite-toggle"]');
  await A.waitForSelector('[data-testid="sync-invite-otp"]', { timeout: 10_000 });
  await A.fill('[data-testid="sync-invite-ttl"]', '5');
  const firstInviteUrl = await A.locator('[data-testid="sync-invite-qr"]').getAttribute('data-qr-text');
  const firstOtp = (await A.locator('[data-testid="sync-invite-otp"]').innerText()).replace(/\D/g, '');
  assert(/^#invite=[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{43}$/.test(new URL(firstInviteUrl).hash), 'invite QR is a one-time invite fragment with groupId, inviteId and secret');
  assert(!firstInviteUrl.includes('sync='), 'invite URL does not carry the long-term sync key');
  assert(!firstInviteUrl.includes(firstOtp), 'QR link does not contain the 6-digit OTP');
  assert(/^\d{6}$/.test(firstOtp), 'host displays a 6-digit one-time password');
  assertEqual(
    await A.locator('[data-testid="sync-invite-link"]').evaluate((element) => element.value),
    firstInviteUrl,
    'displayed invite link matches the QR payload',
  );
  assert((await A.locator('[data-testid="sync-invite-remaining"]').innerText()).includes('残り'), 'invite countdown is shown');
  await A.waitForFunction(
    (previous) => {
      const link = document.querySelector('[data-testid="sync-invite-link"]');
      return link instanceof HTMLTextAreaElement && link.value !== previous;
    },
    firstInviteUrl,
    { timeout: 12_000 },
  );
  await A.waitForFunction(
    () => document.querySelector('[data-testid="sync-invite-notice"]')?.textContent?.includes('有効期限が切れた'),
    null,
    { timeout: 3_000 },
  );
  const inviteUrl = await A.locator('[data-testid="sync-invite-qr"]').getAttribute('data-qr-text');
  const otp = (await A.locator('[data-testid="sync-invite-otp"]').innerText()).replace(/\D/g, '');
  assert(inviteUrl !== firstInviteUrl, 'expired invite is automatically replaced with a fresh URL');
  assertEqual(await A.inputValue('[data-testid="sync-invite-ttl"]'), '5', 'custom expiry minutes stay in the input');
  await A.unroute('**/api/sync/*/invite*');
  await shot(A, '03-sync-invite');

  const storedSync = await A.evaluate(() => ({
    local: localStorage.getItem('neonmark.sync.v1'),
    session: JSON.stringify({ ...sessionStorage }),
    ttl: localStorage.getItem('neonmark.invite.ttl.v1'),
  }));
  const syncKey = JSON.parse(storedSync.local).key;
  assert(Boolean(syncKey) && !inviteUrl.includes(syncKey), 'long-term sync key stays out of the invite URL');
  assert(Boolean(storedSync.local) && storedSync.local.includes(syncKey), 'sync key persists in localStorage for automatic reconnect');
  assert(!storedSync.session.includes(syncKey) && !storedSync.session.includes(otp) && !storedSync.session.includes(inviteUrl), 'sync key and invite are not copied into sessionStorage');
  assertEqual(storedSync.ttl, '5', 'custom invite TTL persists locally');
  await waitForSynced(A);
  assertEqual((await A.locator('.sync-trigger-state').innerText()).trim(), 'ONLINE', 'header shows ONLINE while sync is ready');
  assert((await A.locator('[data-testid="sync-overlay"]').innerText()).includes('Cloudflare HTTPS · E2EE (AES-GCM)'), 'sync panel explains the E2EE transport');
  ok(`created sync group; ${inviteUrl.length}-char one-time invite auto-rotated after expiry (OTP ${otp.slice(0, 3)} ***)`);

  // Device B ---------------------------------------------------------------
  let y4m = null;
  if (cameraAvailable) {
    try {
      y4m = makeFakeCameraVideo(inviteUrl);
    } catch (error) {
      log(`  ! fake camera setup failed, falling back to deep-link open: ${error.message}`);
      y4m = null;
    }
  }
  if (y4m) {
    browserB = await chromium.launch({
      args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`],
    });
    browsers.push(browserB);
  }
  const contextB = await browserB.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    permissions: y4m ? ['camera'] : [],
    serviceWorkers: 'block',
  });
  B = await contextB.newPage();
  watch(B, 'peerB');
  await boot(B);
  await addBookmark(B, { url: 'beta.example.com/two', title: 'Beta Bookmark', tags: 'beta, shared' });
  await B.click('[data-testid="tab-reading"]');
  await addReading(B, { url: 'https://beta.example.com/article', title: 'B Article' });
  await B.click('[data-testid="tab-bookmarks"]');

  if (y4m) {
    await B.click('[data-testid="open-sync"]');
    await B.click('[data-testid="sync-scan"]');
    await B.waitForSelector('[data-testid="sync-otp-input"]', { timeout: 30_000 });
    assertEqual(await B.locator('[data-testid="sync-status"]').count(), 0, 'QR scan alone does not pair: the number confirmation step is required');
    ok('Device B scanned the invite QR via camera (decodeQR) and reached the OTP confirmation step');
  } else {
    await B.goto(inviteUrl, { waitUntil: 'domcontentloaded' });
    await B.waitForSelector('[data-testid="sync-otp-input"]', { timeout: 15_000 });
    assertEqual(await B.locator('[data-testid="sync-status"]').count(), 0, 'opening an invite link alone does not pair without the OTP');
    ok('Opening the invite link directly shows the OTP confirmation step');
  }

  // Wrong OTP is rejected and consumes one of the five attempts.
  const wrongOtp = otp === '000000' ? '111111' : '000000';
  await B.fill('[data-testid="sync-otp-input"]', wrongOtp);
  await B.click('[data-testid="sync-otp-submit"]');
  await B.waitForSelector('[data-testid="sync-setup-error"]');
  const wrongOtpText = await B.locator('[data-testid="sync-setup-error"]').innerText();
  assert(wrongOtpText.includes('番号が違います') && wrongOtpText.includes('残り 4 回'), 'wrong OTP is rejected with remaining attempts');
  ok('wrong OTP is rejected and brute-force attempts are counted down (4 remaining)');

  await B.fill('[data-testid="sync-otp-input"]', otp);
  await B.click('[data-testid="sync-otp-submit"]');
  await B.waitForSelector('[data-testid="sync-status"]', { timeout: 15_000 });

  // The host polls the invite status; once consumed it automatically issues a
  // fresh URL and one-time number.
  await A.waitForFunction(
    (previous) => {
      const link = document.querySelector('[data-testid="sync-invite-link"]');
      return link instanceof HTMLTextAreaElement && link.value !== previous;
    },
    inviteUrl,
    { timeout: 10_000 },
  );
  await A.waitForFunction(
    () => document.querySelector('[data-testid="sync-invite-notice"]')?.textContent?.includes('使用された'),
    null,
    { timeout: 3_000 },
  );
  const rotatedAfterUse = await A.locator('[data-testid="sync-invite-qr"]').getAttribute('data-qr-text');
  assert(rotatedAfterUse !== inviteUrl, 'consumed invite is automatically replaced with a new URL');
  ok('after the invite is consumed, the host automatically issues a new one-time URL and number');

  await waitForSynced(B);
  await waitForSynced(A);
  await A.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 2);
  await B.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 2);
  assertEqual((await bookmarkTitles(A)).sort(), ['Alpha Bookmark', 'Beta Bookmark'], 'A received B bookmark');
  assertEqual((await bookmarkTitles(B)).sort(), ['Alpha Bookmark', 'Beta Bookmark'], 'B received A bookmark');
  await assertStats(A, ['02', '01', '01', '03'], 'A stats after CRDT union');
  await assertStats(B, ['02', '01', '01', '03'], 'B stats after CRDT union');
  assertEqual((await A.locator('.sync-trigger-state').innerText()).trim(), 'ONLINE', 'A remains online after union');
  assertEqual((await B.locator('.sync-trigger-state').innerText()).trim(), 'ONLINE', 'B shows ONLINE');
  await B.click('[data-testid="sync-close"]');
  await A.click('[data-testid="sync-close"]');
  ok('OTP-verified device joined and both converged on 2 bookmarks, 1 unread + 1 completed reading item, 3 tags');

  // Ciphertext only on the wire, no legacy TURN/WebRTC endpoints ---------
  assert(syncRequests.length > 0, 'sync used the Worker API');
  assert(
    syncRequests.every((entry) => /^\/api\/sync\/[A-Za-z0-9_-]{43}\/(push|pull|invite|enroll)$/.test(entry.path)),
    'all sync API calls use the encrypted sync / one-time invite routes',
  );
  const pushes = syncRequests.filter((entry) => entry.method === 'POST' && entry.path.endsWith('/push'));
  assert(pushes.length >= 2, 'both devices pushed encrypted updates');
  const groupId = pushes[0].path.split('/')[3];
  assert(groupId !== syncKey, 'group id is derived from the token, not the raw sync key');
  const invitePosts = syncRequests.filter((entry) => entry.method === 'POST' && entry.path.endsWith('/invite'));
  assert(invitePosts.length >= 3, 'host registered initial, rotated, and post-use invites');
  for (const post of invitePosts) {
    const authorization = post.headers.authorization ?? post.headers.Authorization ?? '';
    assert(/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization), 'invite registration authenticates with the group token');
    assert(!post.body.includes(syncKey) && !post.body.includes(otp) && !post.body.includes(inviteUrl), 'invite registration never sends the raw sync key, OTP or invite secret');
    assert(!post.body.includes('Alpha Bookmark') && !post.body.includes('Beta Bookmark'), 'invite metadata carries no bookmark plaintext');
    const parsed = JSON.parse(post.body);
    assertEqual(Object.keys(parsed).sort(), ['inviteId', 'ttlSeconds', 'verifier', 'wrappedKey'], 'invite registration contains only verifier + wrapped key + TTL metadata');
  }
  const enrolls = syncRequests.filter((entry) => entry.method === 'POST' && entry.path.endsWith('/enroll'));
  assertEqual(enrolls.length, 2, 'guest attempted enrollment twice (wrong OTP, then correct OTP)');
  for (const enroll of enrolls) {
    const authorization = enroll.headers.authorization ?? enroll.headers.Authorization ?? '';
    assert(!authorization, 'enrollment uses the one-time proof, not the long-term group bearer token');
    const parsed = JSON.parse(enroll.body);
    assertEqual(Object.keys(parsed).sort(), ['inviteId', 'proof'], 'enrollment sends only invite id and proof');
    assert(/^[A-Za-z0-9_-]{43}$/.test(parsed.proof), 'proof is derived, not the raw OTP');
    assert(!enroll.body.includes(otp), 'raw OTP never leaves the guest device');
    assert(!enroll.body.includes(syncKey), 'raw sync key never leaves the guest device');
  }
  for (const entry of syncRequests) {
    const text = `${entry.path} ${entry.body ?? ''}`;
    assert(!text.includes(syncKey), 'raw sync key never appears in any sync API request');
    assert(!text.includes(otp) && !text.includes(firstOtp), 'raw OTP never appears in any sync API request');
  }
  for (const push of pushes) {
    const authorization = push.headers.authorization ?? push.headers.Authorization ?? '';
    assert(/^Bearer [A-Za-z0-9_-]{43}$/.test(authorization), 'push authenticates with the derived bearer token');
    assert(!authorization.includes(syncKey), 'raw sync key is never sent to Cloudflare');
    let payload = '';
    try {
      payload = JSON.parse(push.body).payload;
    } catch {
      payload = '';
    }
    assert(/^[A-Za-z0-9_-]{40,}$/.test(payload), 'push body contains only opaque ciphertext');
    assert(
      !push.body.includes('Alpha Bookmark') &&
        !push.body.includes('alpha.example.com') &&
        !push.body.includes('Beta Bookmark') &&
        !push.body.includes('beta.example.com'),
      'plaintext bookmark data never leaves the devices',
    );
  }
  const legacyApiCalls = syncRequests.filter((entry) => /^\/api\/(ice|rooms)/.test(entry.path));
  assertEqual(legacyApiCalls.length, 0, 'no legacy TURN/signaling API is called');
  ok('only proofs/ciphertext reach Cloudflare: no raw sync key or OTP, no bookmark plaintext, no TURN endpoints');

  // Live update A -> B ------------------------------------------------------
  await addBookmark(A, { url: 'https://live.example.com/update', title: 'Live Update', tags: 'live' });
  await waitForBookmark(B, 'Live Update');
  await waitForSynced(A);
  await waitForSynced(B);
  ok('live incremental update A → B delivered in real time');

  // Live update B -> A: complete B's reading item ---------------------------
  await B.click('[data-testid="tab-reading"]');
  await B.locator('[data-testid="reading-item"]', { hasText: 'B Article' }).locator('[data-testid="reading-action-toggle"]').click();
  await B.waitForFunction(() => document.querySelector('[data-testid="stat-done"]')?.textContent === '02');
  await A.waitForFunction(() => document.querySelector('[data-testid="stat-done"]')?.textContent === '02', null, { timeout: 8_000 });
  await A.click('[data-testid="tab-reading"]');
  assert(
    (await A.locator('[data-testid="reading-item"]', { hasText: 'B Article' }).innerText()).includes('未読に戻す'),
    'A shows B Article as completed',
  );
  ok('live reading completion B → A replicated');

  // Live delete B -> A (tombstone) ------------------------------------------
  await B.click('[data-testid="tab-bookmarks"]');
  const liveRowB = B.locator('[data-testid="bookmark-item"]', { hasText: 'Live Update' });
  await liveRowB.locator('[data-testid="bookmark-delete"]').click();
  await liveRowB.locator('[data-testid="bookmark-delete"]').click();
  await B.waitForFunction(() => ![...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((element) => element.textContent?.includes('Live Update')));
  await A.click('[data-testid="tab-bookmarks"]');
  await A.waitForFunction(
    () => ![...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((element) => element.textContent?.includes('Live Update')),
    null,
    { timeout: 8_000 },
  );
  ok('delete tombstone B → A removes the bookmark on the other replica');

  // Concurrent local edits on both devices -> commutative merge --------------
  await Promise.all([
    addBookmark(A, { url: 'https://concurrent-a.example.com', title: 'Concurrent A', tags: 'merge' }),
    addBookmark(B, { url: 'https://concurrent-b.example.com', title: 'Concurrent B', tags: 'merge' }),
  ]);
  for (const [label, page] of [['A', A], ['B', B]]) {
    await page.waitForFunction(
      () =>
        document.querySelectorAll('[data-testid="bookmark-item"]').length === 4 &&
        [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((element) => element.textContent?.includes('Concurrent A')) &&
        [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((element) => element.textContent?.includes('Concurrent B')),
      null,
      { timeout: 10_000 },
    );
    assertEqual((await bookmarkTitles(page)).sort(), ['Alpha Bookmark', 'Beta Bookmark', 'Concurrent A', 'Concurrent B'], `${label} converged after concurrent adds`);
  }
  await assertStats(A, ['04', '00', '02', '04'], 'final A stats after concurrent adds');
  await assertStats(B, ['04', '00', '02', '04'], 'final B stats after concurrent adds');
  ok('concurrent additions from both replicas converge identically (4 bookmarks, 2 done, 4 tags)');

  // Reload persistence + automatic reconnection (no confirmation screen) -----
  await waitForSynced(A);
  await waitForSynced(B);
  await A.reload({ waitUntil: 'domcontentloaded' });
  await A.waitForSelector('[data-testid="bookmark-item"]');
  await waitForSynced(A);
  assertEqual(await A.locator('[data-testid="sync-overlay"]').count(), 0, 'reload does not reopen the sync setup dialog');
  assertEqual(await bookmarkCount(A), 4, 'A restored synced bookmarks after reload');
  await addBookmark(A, { url: 'https://after-reload.example.com', title: 'After Reload' });
  await waitForBookmark(B, 'After Reload');
  await waitForSynced(A);
  await waitForSynced(B);
  await Promise.all([A.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 5), B.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 5)]);
  ok('reload automatically reconnects to the group and resumes live updates without re-pairing');

  await B.reload({ waitUntil: 'domcontentloaded' });
  await B.waitForSelector('[data-testid="bookmark-item"]');
  await waitForSynced(B);
  assertEqual(await bookmarkCount(B), 5, 'B restored synced bookmarks after reload');
  await addBookmark(B, { url: 'https://after-b-reload.example.com', title: 'After B Reload' });
  await waitForBookmark(A, 'After B Reload');
  await waitForSynced(A);
  await waitForSynced(B);
  await Promise.all([A.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 6), B.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 6)]);
  ok('guest B also reconnects automatically after reload and pushes new changes');

  // Simulate an old/broken device state: localStorage cursor far ahead of the
  // durable cursor, and no committed-cursor marker in IndexedDB.
  await B.evaluate(async () => {
    const record = JSON.parse(localStorage.getItem('neonmark.sync.v1') || '{}');
    record.cursor = 999999;
    localStorage.setItem('neonmark.sync.v1', JSON.stringify(record));
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('neonmark-db');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').delete('sync-cursor-v1');
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  });

  // Only one device running at a time: server log replays on later open ------
  await B.close();
  B = null;
  await addBookmark(A, { url: 'https://b-closed.example.com', title: 'B Was Closed' });
  await waitForSynced(A); // push acknowledged while B is not running
  await A.close();
  A = null;

  B = await contextB.newPage();
  watch(B, 'peerB');
  await boot(B);
  await waitForSynced(B);
  await waitForBookmark(B, 'B Was Closed');
  assertEqual(await bookmarkCount(B), 7, 'B replayed the update made while only A was running');
  ok('A-only edit persisted server-side and replayed when B opened later');
  await B.waitForFunction(
    () => {
      const record = JSON.parse(localStorage.getItem('neonmark.sync.v1') || '{}');
      return typeof record.cursor === 'number' && record.cursor > 0 && record.cursor < 999999;
    },
    null,
    { timeout: 10_000 },
  );
  const repairedCursor = await B.evaluate(() => JSON.parse(localStorage.getItem('neonmark.sync.v1') || '{}').cursor);
  const committedCursor = await B.evaluate(
    () =>
      new Promise((resolve) => {
        const request = indexedDB.open('neonmark-db');
        request.onsuccess = () => {
          const db = request.result;
          const tx = db.transaction('kv').objectStore('kv').get('sync-cursor-v1');
          tx.onsuccess = () => {
            const value = tx.result;
            resolve(
              value instanceof Uint8Array && value.byteLength >= 4
                ? new DataView(value.buffer, value.byteOffset, value.byteLength).getUint32(0, false)
                : 0,
            );
          };
        };
      }),
  );
  assertEqual(committedCursor, repairedCursor, 'durable cursor commit matches localStorage after replay');
  ok('oversized/missing durability cursor is clamped, missing log is replayed, and cursor commits only after IndexedDB save');

  await addBookmark(B, { url: 'https://a-closed.example.com', title: 'A Was Closed' });
  await waitForSynced(B);
  await B.close();
  B = null;

  A = await contextA.newPage();
  watch(A, 'peerA');
  await boot(A);
  await waitForSynced(A);
  await waitForBookmark(A, 'A Was Closed');
  assertEqual(await bookmarkCount(A), 8, 'A replayed the update made while only B was running');
  ok('B-only edit also replayed when A opened later');

  // Offline edits survive close/reopen through the durable outbox -----------
  await contextA.setOffline(true);
  await addBookmark(A, { url: 'https://queued-offline.example.com', title: 'Queued Offline' });
  await A.waitForFunction(() => {
    const trigger = document.querySelector('[data-testid="open-sync"]');
    return trigger?.getAttribute('data-sync-pending') === '1' && trigger?.getAttribute('data-sync-status') === 'offline';
  });
  assertEqual(await bookmarkCount(A), 9, 'offline bookmark added locally');
  await A.waitForTimeout(250);
  await A.close();
  A = null;
  await contextA.setOffline(false);

  A = await contextA.newPage();
  watch(A, 'peerA');
  await boot(A);
  await waitForSynced(A); // restored outbox is flushed automatically
  assertEqual(await bookmarkCount(A), 9, 'offline bookmark survived close/reopen');
  B = await contextB.newPage();
  watch(B, 'peerB');
  await boot(B);
  await waitForSynced(B);
  await waitForBookmark(B, 'Queued Offline');
  assertEqual(await bookmarkCount(B), 9, 'queued offline edit reached B');
  ok('offline edit queued in IndexedDB, survived app close, flushed on reopen and replayed to the other device');

  // Explicit disconnect stops sync and keeps device-local data --------------
  await A.click('[data-testid="open-sync"]');
  await A.waitForSelector('[data-testid="sync-disconnect"]');
  await A.click('[data-testid="sync-disconnect"]');
  assertEqual(await A.locator('[data-testid="sync-disconnect"]').getAttribute('data-armed'), 'true', 'first click only arms disconnect');
  assert((await A.locator('[data-testid="sync-disconnect"]').innerText()).includes('もう一度押して解除'), 'armed button asks for a second click');
  assertEqual(await A.locator('[data-testid="sync-status"]').count(), 1, 'first click does not disconnect');
  await A.click('[data-testid="sync-disconnect"]');
  await A.waitForSelector('[data-testid="sync-create"]');
  assertEqual(await A.evaluate(() => localStorage.getItem('neonmark.sync.v1')), null, 'disconnect removes the stored sync configuration');
  const triggerAfterDisconnect = await A.locator('[data-testid="open-sync"]').evaluate((el) => ({
    key: el.getAttribute('data-sync-key'),
    status: el.getAttribute('data-sync-status'),
    pending: el.getAttribute('data-sync-pending'),
  }));
  assertEqual(triggerAfterDisconnect, { key: 'none', status: 'idle', pending: '0' }, 'header returns to unconfigured state');
  await A.click('[data-testid="sync-close"]');
  await addBookmark(A, { url: 'https://after-unpair.example.com', title: 'After Unpair' });
  await A.waitForTimeout(1_500);
  assertEqual(await bookmarkCount(B), 9, 'B does not receive edits after A explicitly disconnects');
  assertEqual(await bookmarkCount(A), 10, 'A keeps editing locally after disconnect');
  await A.reload({ waitUntil: 'domcontentloaded' });
  await A.waitForSelector('[data-testid="bookmark-item"]');
  await A.waitForFunction(() => document.querySelector('[data-testid="open-sync"]')?.getAttribute('data-sync-key') === 'none');
  assertEqual(await bookmarkCount(A), 10, 'local edits persist after disconnect + reload');
  assertEqual(await A.locator('[data-testid="sync-overlay"]').count(), 0, 'disconnected device does not auto-join on reload');
  ok('explicit disconnect stays disconnected across edits and reload while local data is preserved');

  // Re-join requires a fresh one-time invite issued by another paired device.
  await B.click('[data-testid="open-sync"]');
  await B.waitForSelector('[data-testid="sync-status"]');
  await B.click('[data-testid="sync-invite-toggle"]');
  await B.waitForSelector('[data-testid="sync-invite-otp"]', { timeout: 10_000 });
  const rejoinInvite = await B.locator('[data-testid="sync-invite-link"]').inputValue();
  const rejoinOtp = (await B.locator('[data-testid="sync-invite-otp"]').innerText()).replace(/\D/g, '');
  await A.click('[data-testid="open-sync"]');
  await A.fill('[data-testid="sync-join-input"]', rejoinInvite);
  await A.click('[data-testid="sync-join-submit"]');
  await A.waitForSelector('[data-testid="sync-otp-input"]', { timeout: 10_000 });
  await A.fill('[data-testid="sync-otp-input"]', rejoinOtp);
  await A.click('[data-testid="sync-otp-submit"]');
  await A.waitForSelector('[data-testid="sync-status"]', { timeout: 15_000 });
  await waitForSynced(A);
  await waitForBookmark(B, 'After Unpair');
  await B.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 10, null, { timeout: 10_000 });
  await A.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 10, null, { timeout: 10_000 });
  await assertStats(A, ['10', '00', '02', '04'], 'A stats after rejoin');
  await assertStats(B, ['10', '00', '02', '04'], 'B stats after rejoin');
  await waitForSynced(A);
  await waitForSynced(B);
  await shot(A, '05-sync-rejoined');
  await B.click('[data-testid="sync-close"]');
  ok('re-joining via a fresh one-time invite+OTP replays server log and merges the post-disconnect edit on both devices');

  // Runtime security checks ------------------------------------------------
  const laterPushes = syncRequests.filter((entry) => entry.method === 'POST' && entry.path.endsWith('/push'));
  for (const push of laterPushes) {
    assert(
      !push.body.includes('After Unpair') &&
        !push.body.includes('Queued Offline') &&
        !push.body.includes('B Was Closed') &&
        !push.body.includes('A Was Closed'),
      'all later push bodies remain ciphertext-only',
    );
  }
  const unexpectedErrors = errors.filter(
    (entry) =>
      !/Failed to load resource: net::ERR_INTERNET_DISCONNECTED/.test(entry) &&
      !/Failed to load resource: net::ERR_NETWORK_CHANGED/.test(entry) &&
      !/Failed to load resource: net::ERR_ABORTED/.test(entry) &&
      !/Failed to load resource: the server responded with a status of (403|404)/.test(entry),
  );
  assertEqual(unexpectedErrors, [], 'no unexpected console/page errors in Phase 2');

  await contextA.close().catch(() => {});
  await contextB.close().catch(() => {});
  if (y4m && browserB !== browser) {
    await browserB.close().catch(() => {});
    browsers.splice(browsers.indexOf(browserB), 1);
  }
}

// ---------------------------------------------------------------------------
// Phase 3: PWA

// ---------------------------------------------------------------------------

async function testPhase3(browser) {
  log('\n[3/5] Phase 3 — PWA: manifest, Service Worker, offline cache');
  const errors = [];
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
  });
  const page = await context.newPage();
  trackPage(page, 'pwa', errors);
  await boot(page);

  // Workers Static Assets must apply public/_headers (CSP, Permissions-Policy…).
  const securityHeaders = await page.evaluate(async () => {
    const response = await fetch('/', { cache: 'no-store' });
    return {
      csp: response.headers.get('content-security-policy') ?? '',
      permissions: response.headers.get('permissions-policy') ?? '',
      referrer: response.headers.get('referrer-policy') ?? '',
      frame: response.headers.get('x-frame-options') ?? '',
      nosniff: response.headers.get('x-content-type-options') ?? '',
      coop: response.headers.get('cross-origin-opener-policy') ?? '',
    };
  });
  assert(securityHeaders.csp.includes("default-src 'self'"), 'CSP default-src self');
  assert(securityHeaders.csp.includes("'wasm-unsafe-eval'"), 'CSP allows Wasm without unsafe-eval');
  assert(!securityHeaders.csp.includes("'unsafe-eval'"), 'CSP does not allow unsafe-eval');
  assert(securityHeaders.csp.includes("frame-ancestors 'none'"), 'CSP blocks framing');
  assert(securityHeaders.permissions.includes('camera=(self)'), 'camera allowed for self only');
  assert(securityHeaders.permissions.includes('microphone=()'), 'microphone disabled');
  assertEqual(securityHeaders.referrer, 'no-referrer', 'Referrer-Policy header');
  assertEqual(securityHeaders.frame, 'DENY', 'X-Frame-Options header');
  assertEqual(securityHeaders.nosniff, 'nosniff', 'X-Content-Type-Options header');
  assertEqual(securityHeaders.coop, 'same-origin', 'COOP header');
  ok('Workers Static Assets applies CSP (wasm-unsafe-eval only) + Permissions-Policy + Referrer-Policy + COOP');

  // Manifest + iOS/meta tags ------------------------------------------------
  const head = await page.evaluate(() => ({
    manifestHref: document.querySelector('link[rel="manifest"]')?.getAttribute('href') ?? '',
    appleCapable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.getAttribute('content') ?? '',
    appleStatus: document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute('content') ?? '',
    appleIcon: document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute('href') ?? '',
    theme: document.querySelector('meta[name="theme-color"]')?.getAttribute('content') ?? '',
    referrer: document.querySelector('meta[name="referrer"]')?.getAttribute('content') ?? '',
    viewport: document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '',
  }));
  assert(head.manifestHref.includes('manifest'), 'manifest link injected');
  assertEqual(head.appleCapable, 'yes', 'iOS web app capable meta');
  assertEqual(head.appleStatus, 'black-translucent', 'iOS status bar style');
  assert(head.appleIcon.includes('apple-touch-icon'), 'apple-touch-icon present');
  assert(head.viewport.includes('viewport-fit=cover'), 'viewport-fit=cover for notched iPhones');
  assertEqual(head.theme, '#141517', 'theme-color matches background');
  assertEqual(head.referrer, 'no-referrer', 'outbound link navigations send no referrer');
  const manifest = await page.evaluate(async () => {
    const href = document.querySelector('link[rel="manifest"]')?.getAttribute('href');
    const response = await fetch(href);
    return response.json();
  });
  assertEqual(manifest.name, 'BABEL NEST — Bookmark & Reading Terminal', 'manifest name uses BABEL NEST');
  assertEqual(manifest.short_name, 'BABEL NEST', 'manifest short_name uses BABEL NEST');
  assertEqual(manifest.display, 'standalone', 'manifest display standalone');
  assertEqual(manifest.theme_color, '#000000', 'manifest theme_color');
  assertEqual(manifest.background_color, '#000000', 'manifest background_color matches system gesture bar');
  assertEqual(manifest.lang, 'ja', 'manifest lang');
  assert(manifest.icons.some((icon) => icon.sizes === '192x192' && icon.purpose === 'any'), '192 icon');
  assert(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'any'), '512 icon');
  assert(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'), 'maskable 512 icon');
  assertEqual(manifest.share_target.action, '/share-target', 'manifest share_target action');
  assertEqual(manifest.share_target.method, 'POST', 'manifest share_target method');
  assertEqual(manifest.share_target.enctype, 'multipart/form-data', 'manifest share_target enctype');
  assertEqual(manifest.share_target.params, { title: 'title', text: 'text', url: 'url' }, 'manifest share_target params');
  const iconStatuses = await page.evaluate(async (icons) => {
    const results = [];
    for (const icon of icons) {
      const response = await fetch(icon.src);
      results.push({ src: icon.src, ok: response.ok, type: response.headers.get('content-type') ?? '' });
    }
    const apple = await fetch(document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href'));
    results.push({ src: 'apple-touch-icon', ok: apple.ok, type: apple.headers.get('content-type') ?? '' });
    return results;
  }, manifest.icons);
  assert(iconStatuses.every((icon) => icon.ok && icon.type.includes('image/png')), 'all PWA icons resolve as PNG');
  assertEqual(await page.locator('.brand-name').innerText(), 'BABEL NEST', 'header brand is BABEL NEST');
  assert((await page.title()).startsWith('BABEL NEST'), 'document title uses BABEL NEST');
  ok('manifest (standalone, theme, 192/512 + maskable icons) and iOS meta tags');

  // Service Worker + precache ----------------------------------------------
  await page.waitForFunction(
    async () => {
      if (!('serviceWorker' in navigator)) return false;
      const registration = await navigator.serviceWorker.ready;
      return registration.active?.state === 'activated' && Boolean(navigator.serviceWorker.controller);
    },
    null,
    { timeout: 20_000 },
  );
  const swInfo = await page.evaluate(async () => {
    const keys = await caches.keys();
    const cache = await caches.open(keys.find((key) => key.startsWith('workbox-precache')) ?? keys[0]);
    const requests = await cache.keys();
    const urls = requests.map((request) => new URL(request.url).pathname);
    return {
      controller: Boolean(navigator.serviceWorker.controller),
      cacheKeys: keys,
      cachedCount: requests.length,
      cachesWasm: urls.some((url) => url.endsWith('.wasm')),
      cachesCss: urls.some((url) => url.endsWith('.css')),
      cachesJs: urls.some((url) => url.endsWith('.js')),
      cachesHtml: urls.some((url) => url.endsWith('index.html') || url === '/'),
      cachesFont: urls.some((url) => url.endsWith('.woff2')),
      cachesIcon: urls.some((url) => url.includes('icon-512')),
    };
  });
  assert(swInfo.controller, 'Service Worker controls the page');
  assert(swInfo.cachesWasm && swInfo.cachesCss && swInfo.cachesJs && swInfo.cachesHtml && swInfo.cachesIcon, 'precache includes app shell, wasm, css and icons');
  assert(swInfo.cachedCount >= 12, 'precache populated');
  await page.waitForFunction(
    () => document.querySelector('[data-testid="app-topbar"]')?.getAttribute('data-offline-ready') === 'true',
  );
  ok(`Service Worker active; custom SW precache holds ${swInfo.cachedCount} entries (wasm, html, css, js, icons)`);

  // Mobile screenshots before going offline ---------------------------------
  await addBookmark(page, { url: 'offline.example.com/note', title: 'Offline Note', tags: 'pwa' });
  await shot(page, '06-mobile-bookmarks');
  await page.click('[data-testid="open-sync"]');
  await page.waitForSelector('[data-testid="sync-overlay"]');
  await shot(page, '07-mobile-sync');
  await page.click('[data-testid="sync-close"]');
  await page.click('[data-testid="tab-reading"]');
  await addReading(page, { url: 'https://offline.example.com/read', title: 'Offline Read' });
  await page.waitForTimeout(500);
  ok('mobile viewport + touch: PWA install hint, sync panel and forms usable');

  // Offline reload + offline mutation ---------------------------------------
  await context.setOffline(true);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="bookmark-item"]', { timeout: 15_000 });
  assertEqual(await page.locator('[data-testid="app-topbar"]').getAttribute('data-online'), 'false', 'header marks offline');
  assert((await page.locator('[data-testid="net-offline"]').innerText()).includes('OFFLINE'), 'header shows OFFLINE');
  await page.setViewportSize({ width: 320, height: 640 });
  assertEqual(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    true,
    'compact offline header fits 320px without horizontal overflow',
  );
  await page.setViewportSize({ width: 390, height: 844 });
  assertEqual((await page.locator('.stat-value').allTextContents()).slice(0, 2), ['01', '01'], 'bookmark and unread reading restored offline');
  assert((await bookmarkTitles(page))[0].includes('Offline Note'), 'bookmark rendered from IndexedDB offline');
  await addBookmark(page, { url: 'offline2.example.com/while-offline', title: 'Added Offline', tags: 'pwa' });
  await page.click('[data-testid="tab-reading"]');
  await page.click('[data-testid="reading-filter-unread"]');
  assert((await page.locator('[data-testid="reading-item-title"]').textContent()).includes('Offline Read'), 'reading list data present offline');
  await shot(page, '08-mobile-offline');
  await context.setOffline(false);
  ok('offline reload served by Service Worker; IndexedDB data loaded and CRUD works while offline');

  assertEqual(errors, [], 'no console/page errors in Phase 3');
  await context.close();
}

// ---------------------------------------------------------------------------
// Phase 4: appearance, privacy, tags, backup and browser migration
// ---------------------------------------------------------------------------

function writeJsonFile(name, value) {
  mkdirSync(TMP, { recursive: true });
  const filePath = path.join(TMP, name);
  writeFileSync(filePath, JSON.stringify(value, null, 2));
  return filePath;
}

function b64urlBytes(bytes) {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/** Build a legacy v1 encrypted backup (210k iterations, no AAD) to verify backwards compatibility. */
async function makeLegacyV1Backup() {
  const data = {
    format: 'neonmark-backup',
    version: 1,
    exportedAt: Date.now(),
    bookmarks: [
      {
        url: 'https://legacy.example/v1-backup',
        title: 'Legacy V1 Backup',
        tags: ['legacy'],
        createdAt: Date.now(),
        hidden: false,
      },
    ],
    reading: [],
  };
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode('legacy-pass-123'),
    'PBKDF2',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 210_000 },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(data))),
  );
  return {
    format: 'neonmark-encrypted-backup',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: 210_000,
    salt: b64urlBytes(salt),
    iv: b64urlBytes(iv),
    ciphertext: b64urlBytes(cipher),
  };
}

async function testPhase4(browser) {
  log('\n[4/5] Phase 4 — settings, privacy, reading tags, backup and browser migration');
  const errors = [];

  // 4.1 Appearance, link behavior and PWA-only external-browser mode ---------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
    const page = await ctx.newPage();
    trackPage(page, 'appearance', errors);
    await boot(page);
    assertEqual(await page.locator('[data-testid="bookmark-details"]').evaluate((el) => el.open), false, 'optional bookmark fields start collapsed');
    assert(await page.locator('[data-testid="bookmark-url"]').isVisible() && await page.locator('[data-testid="bookmark-submit"]').isVisible(), 'URL field and 保存 button are immediately visible');
    ok('bookmark quick add shows only URL + 保存 by default; title/tags/options are under a compact details toggle');
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await page.keyboard.press('/');
    assertEqual(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'bookmark-search', 'slash focuses quick search');
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    await page.keyboard.press('n');
    assertEqual(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'bookmark-url', 'N focuses the quick-add URL field');
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    ok('keyboard-first quick access: / focuses search, N focuses quick add');
    const toolbarHeights = await page.evaluate(() =>
      ['bookmark-search', 'bookmark-sort', 'private-toggle', 'bookmark-view-list'].map((id) =>
        Math.round(document.querySelector(`[data-testid="${id}"]`)?.getBoundingClientRect().height ?? 0),
      ),
    );
    assert(toolbarHeights.every((height) => Math.abs(height - toolbarHeights[0]) <= 0.5), 'bookmark toolbar controls share the same height');
    await addBookmark(page, { url: 'reuse.example.com/one', title: 'Reusable', tags: 'reuse, work' });
    await page.click('[data-testid="open-settings"]');
    await page.waitForSelector('[data-testid="settings-overlay"]');
    assertEqual(await page.locator('[data-testid="external-browser-select"]').count(), 0, 'no Android browser-package selector on PC');
    assert(!(await page.locator('[data-testid="settings-overlay"]').innerText()).includes('拡張クライアント'), 'Android-only extension-client hint is hidden on PC');
    assertEqual(await page.locator('[data-testid="download-extension"]').count(), 1, 'PC settings offers extension download');
    assert((await page.locator('[data-testid="download-extension"]').getAttribute('href')).includes('babel-nest-extension.zip'), 'extension download points to ZIP');
    assertEqual(await page.locator('[data-testid="download-extension-firefox"]').count(), 1, 'PC settings offers Firefox extension download');
    assert((await page.locator('[data-testid="download-extension-firefox"]').getAttribute('href')).includes('babel-nest-extension-firefox.zip'), 'Firefox extension download points to ZIP');

    await page.click('[data-testid="theme-default"]');
    await page.emulateMedia({ colorScheme: 'light' });
    assertEqual(await page.evaluate(() => document.documentElement.dataset.theme), 'light', 'default theme follows system light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 2000 });
    assertEqual(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'default theme follows system dark');
    assertEqual(await page.locator('[data-testid="theme-glass"]').count(), 0, 'removed liquid glass theme is not offered');
    assertEqual(
      await page.locator('[data-testid="app-topbar"]').evaluate((el) => getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter),
      'none',
      'header avoids backdrop-filter blur for performance',
    );
    assertEqual(
      await page.locator('[data-testid="settings-overlay"]').evaluate((el) => getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter),
      'none',
      'settings overlay avoids backdrop-filter blur for performance',
    );
    await page.click('[data-testid="theme-light"]');
    let appearance = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      bg: getComputedStyle(document.documentElement).getPropertyValue('--bg').trim(),
      scheme: getComputedStyle(document.documentElement).colorScheme,
      meta: document.querySelector('meta[name="theme-color"]')?.getAttribute('content'),
    }));
    assertEqual(appearance, { theme: 'light', bg: '#f6f7f9', scheme: 'light', meta: '#f6f7f9' }, 'light theme applied');
    await page.waitForTimeout(250); // let the 150ms theme color transition finish
    await page.locator('[data-testid="privacy-new-password"]').focus();
    const focusStyle = await page.locator('[data-testid="privacy-new-password"]').evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, color: style.color };
    });
    assertEqual(focusStyle.background, 'rgb(255, 255, 255)', 'light theme keeps input background light when focused');
    assert(focusStyle.color !== focusStyle.background, 'focused input keeps readable text contrast');
    await page.locator('[data-testid="theme-light"]').focus();

    await page.click('[data-testid="theme-black"]');
    assertEqual(
      await page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()]),
      ['black', '#000'],
      'pure black theme applied',
    );
    await page.click('[data-testid="theme-dark"]');
    assertEqual(
      await page.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()]),
      ['dark', '#141517'],
      'dark theme restored',
    );

    await page.locator('[data-testid="accent-preset"]').nth(1).click();
    assertEqual(
      await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()),
      '#38bdf8',
      'accent preset applied',
    );
    assertEqual(await page.locator('[data-testid="accent-system"]').count(), 0, 'Material You / system accent option is removed');
    assertEqual(await page.evaluate(() => 'accentSource' in JSON.parse(localStorage.getItem('neonmark.settings.v1') ?? '{}')), false, 'accentSource is no longer stored');
    await page.click('[data-testid="accent-custom"]');
    await page.waitForSelector('[data-testid="color-picker"]');
    assertEqual(
      await page.evaluate(() => document.querySelector('.picker-overlay')?.closest('[data-testid="settings-overlay"]') === null),
      true,
      'color picker overlays settings outside its stacking context',
    );
    await page.fill('[data-testid="color-hex"]', '#ff00aa');
    assertEqual(await page.inputValue('[data-testid="color-hex"]'), 'ff00aa', 'hex input stores digits without dropping the fixed # prefix');
    assertEqual(await page.locator('.hex-hash').innerText(), '#', 'hex # prefix stays visible');
    await page.click('[data-testid="color-apply"]');
    await page.waitForSelector('[data-testid="color-picker"]', { state: 'detached' });
    assertEqual(
      await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()),
      '#ff00aa',
      'custom accent color applied via custom picker',
    );
    assertEqual(
      await page.evaluate(() => JSON.parse(localStorage.getItem('neonmark.settings.v1') ?? '{}').accentSource),
      undefined,
      'custom accent does not store accentSource',
    );

    // Non-PWA browser: in-app mode is stored, but links keep normal new-tab behavior.
    await page.click('[data-testid="link-mode-in-app"]');
    assertEqual(await page.locator('[data-testid="link-mode-in-app"]').getAttribute('aria-pressed'), 'true', 'in-app mode selectable');
    await page.click('[data-testid="language-en"]');
    await page.waitForFunction(() => document.querySelector('#settings-title')?.textContent === 'Settings & backup');
    assertEqual(await page.evaluate(() => document.documentElement.lang), 'en', 'English language applied');
    assertEqual(await page.locator('#settings-title').innerText(), 'Settings & backup', 'settings title is translated to English');
    await page.click('[data-testid="settings-close"]');
    assertEqual(await page.locator('[data-testid="bookmark-item-title"]:visible').getAttribute('target'), '_blank', 'non-PWA browser keeps new-tab behavior');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="bookmark-item"]');
    appearance = await page.evaluate(() => ({
      theme: document.documentElement.dataset.theme,
      lang: document.documentElement.lang,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      settings: JSON.parse(localStorage.getItem('neonmark.settings.v1') ?? '{}'),
    }));
    assertEqual(appearance.theme, 'dark', 'theme survives reload');
    assertEqual(appearance.lang, 'en', 'English language survives reload');
    assertEqual(appearance.settings.language, 'en', 'language selection is persisted');
    assertEqual(await page.locator('.tab-label').first().innerText(), 'Bookmarks', 'English UI renders after reload');
    assertEqual(appearance.accent, '#ff00aa', 'accent survives reload');
    assertEqual(appearance.settings.linkMode, 'in-app', 'link mode persists');
    assertEqual(await page.locator('[data-testid="bookmark-item-title"]:visible').getAttribute('target'), '_blank', 'non-PWA link target remains _blank after reload');
  ok('light / dark / pure-black themes, preset + custom accents and settings persistence work');

    // PWA (standalone) context: default opens the system browser (_blank), optional in-app mode (_self).
    const pwaCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
    });
    await pwaCtx.addInitScript(() => {
      const original = window.matchMedia.bind(window);
      window.matchMedia = (query) => {
        if (query.includes('display-mode: standalone')) {
          return {
            matches: true,
            media: query,
            onchange: null,
            addEventListener() {},
            removeEventListener() {},
            addListener() {},
            removeListener() {},
            dispatchEvent() {
              return false;
            },
          };
        }
        return original(query);
      };
    });
    const pwa = await pwaCtx.newPage();
    trackPage(pwa, 'pwa-links', errors);
    await boot(pwa);
    await addBookmark(pwa, { url: 'https://pwa-link.example.com/a', title: 'PWA Link' });
    const pwaLink = pwa.locator('[data-testid="bookmark-item-title"]:visible');
    const bridgeHref = await pwaLink.getAttribute('href');
    assert(bridgeHref.startsWith('intent://open?url=https%3A%2F%2Fpwa-link.example.com%2Fa#Intent;'), 'Android PWA uses the extension-client bridge href');
    assert(
      bridgeHref.includes('scheme=neonmark-open;') &&
        bridgeHref.includes('package=dev.neonmark.client;') &&
        bridgeHref.includes('action=android.intent.action.VIEW;') &&
        bridgeHref.includes('category=android.intent.category.BROWSABLE;') &&
        bridgeHref.includes('S.browser_fallback_url=https%3A%2F%2Fpwa-link.example.com%2Fa'),
      'bridge intent carries the encoded URL, extension client package, ACTION_VIEW, BROWSABLE and fallback URL',
    );
    assertEqual(await pwaLink.getAttribute('target'), '_self', 'bridge intent uses native same-frame handoff');
    assertEqual(await pwa.locator('[data-testid="app-topbar"]').getAttribute('data-standalone'), 'true', 'PWA context is detected as standalone');
    await pwa.click('[data-testid="open-settings"]');
    const androidSettings = await pwa.locator('[data-testid="settings-overlay"]').innerText();
    assertEqual(await pwa.locator('[data-testid="external-browser-select"]').count(), 0, 'browser-package dropdown was removed');
    assert(!androidSettings.toLowerCase().includes('vanadium'), 'settings do not advertise a specific browser brand');
    assert(androidSettings.includes('BABEL NEST拡張クライアント経由で既定のブラウザ'), 'Android shows the neutral extension-client hint');
    assertEqual(await pwa.locator('[data-testid="download-client"]').count(), 1, 'Android settings offers extension client download');
    assert((await pwa.locator('[data-testid="download-client"]').getAttribute('href')).includes('babel-nest-client.apk'), 'client download points to APK');
    await pwa.click('[data-testid="client-verification-open"]');
    assertEqual((await pwa.locator('[data-testid="client-package"]').innerText()).trim(), 'dev.neonmark.client', 'client package shown in verification dialog');
    assert((await pwa.locator('[data-testid="client-cert"]').innerText()).includes('29:CF:75:4D'), 'signing certificate hash shown');
    assert(await pwa.locator('[data-testid="client-verification-copy"]').isVisible(), 'copy verification info button is visible');
    await pwa.keyboard.press('Escape');
    await pwa.click('[data-testid="link-mode-in-app"]');
    await pwa.click('[data-testid="settings-close"]');
    assertEqual(await pwaLink.getAttribute('target'), '_self', 'PWA in-app mode stays inside the app');
    assertEqual(await pwaLink.getAttribute('href'), 'https://pwa-link.example.com/a', 'in-app mode uses the normal https href');
    await pwa.click('[data-testid="open-settings"]');
    await pwa.click('[data-testid="link-mode-external"]');
    await pwa.click('[data-testid="settings-close"]');
    const restoredHref = await pwaLink.getAttribute('href');
    assert(restoredHref.startsWith('intent://open?url=') && restoredHref.includes('package=dev.neonmark.client;'), 'PWA can switch back to the default-browser bridge mode');
    assertEqual(await pwaLink.getAttribute('target'), '_self', 'external intent mode remains a native handoff');
    ok('Android PWA routes external links through the BABEL NEST extension client to the default browser; settings stay neutral and minimal');
    await pwaCtx.close();
    ok('PWA defaults to the default browser, with an opt-in in-app link mode');

    // 4.2 Reading-list tags + tag reuse -------------------------------------
    await page.click('[data-testid="tab-reading"]');
    await page.waitForSelector('[data-testid="reading-url"]:visible');
    await openReadingDetails(page);
    const readingSuggestions = page.locator('[data-testid="tag-suggest"]:visible');
    assertEqual((await readingSuggestions.allTextContents()).sort(), ['#reuse', '#work'], 'existing bookmark tags are offered in the reading form');
    await readingSuggestions.filter({ hasText: '#reuse' }).click();
    assertEqual(await page.inputValue('[data-testid="reading-tags"]'), 'reuse', 'clicking a suggested tag fills the reading tags input');
    await page.fill('[data-testid="reading-tags"]', 'reuse, longread');
    await page.fill('[data-testid="reading-url"]', 'reading.example.com/one');
    await page.fill('[data-testid="reading-title"]', 'Tagged Reading');
    await page.click('[data-testid="reading-submit"]');
    await page.waitForSelector('[data-testid="reading-item"]:visible');
    await page.waitForSelector('[data-testid="reading-tag-chip"]:visible');
    const readingChipTexts = await page.locator('[data-testid="reading-tag-chip"]:visible').allTextContents();
    assert(readingChipTexts.some((text) => text.includes('#longread')), 'reading tags appear as filter chips');
    assertEqual((await page.locator('.stat-value').allTextContents())[3], '03', 'reading tags are included in the tag statistic');

    assertEqual(
      await page.evaluate(() => {
        const row = document.querySelector('[data-testid="reading-item"]');
        return row?.querySelector('.row-foot')?.parentElement === row;
      }),
      true,
      'reading row actions use the same side column as bookmarks',
    );
    await page.click('[data-testid="reading-edit-tags-open"]:visible');
    await page.fill('[data-testid="reading-edit-tags"]', 'beta, shared');
    await page.click('[data-testid="reading-edit-tags-save"]');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="reading-tag-chip"]')].some((el) => el.textContent?.includes('#beta')),
    );
    assert((await page.locator('[data-testid="reading-item"]:visible').innerText()).includes('beta'), 'edited reading tags are shown on the item');

    await page.click('[data-testid="tab-bookmarks"]');
    await page.waitForSelector('[data-testid="bookmark-url"]:visible');
    await openBookmarkDetails(page);
    const bookmarkTagInput = page.locator('[data-testid="tag-suggest"]:visible').filter({ hasText: '#shared' });
    assertEqual(await bookmarkTagInput.count(), 1, 'reading tags become reusable suggestions for bookmarks');
    await bookmarkTagInput.click();
    assertEqual(await page.inputValue('[data-testid="bookmark-tags"]'), 'shared', 'clicking a reused tag fills bookmark tags');
    await page.fill('[data-testid="bookmark-url"]', 'reuse.example.com/two');
    await page.fill('[data-testid="bookmark-title"]', 'Reused Tag');
    await page.click('[data-testid="bookmark-submit"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]:not([hidden])').length >= 1 || document.querySelectorAll('[data-testid="bookmark-item"]').length === 2);
    assert((await page.locator('[data-testid="bookmark-item"]:visible').filter({ hasText: 'Reused Tag' }).innerText()).includes('shared'), 'reused tag is attached to the new bookmark');
    assertEqual((await page.locator('.stat-value').allTextContents())[3], '04', 'tags are deduplicated across bookmarks and reading list');
    ok('reading-list tags, tag editing/filtering and one-click tag reuse work');

    // Grid / list display modes (default list)
    assertEqual(await page.locator('[data-testid="bookmark-list"]').getAttribute('data-view'), 'list', 'default bookmark view is list');
    assertEqual(await page.locator('[data-testid="bookmark-view-list"]').getAttribute('aria-pressed'), 'true', 'list toggle is active by default');
    await page.click('[data-testid="bookmark-view-grid"]');
    assert((await page.locator('[data-testid="bookmark-list"]').getAttribute('class')).includes('is-grid'), 'bookmark grid class applied');
    assertEqual(await page.locator('[data-testid="bookmark-list"]').evaluate((el) => getComputedStyle(el).display), 'grid', 'bookmark list becomes CSS grid');
    assertEqual(await page.evaluate(() => localStorage.getItem('neonmark.view.bookmarks.v1')), 'grid', 'bookmark view mode persists');
    await page.locator('[data-testid="bookmark-edit"]').first().click();
    const gridEditWidth = await page.locator('.bookmark-row.is-editing').evaluate((row) => {
      const list = row.parentElement;
      return list ? row.getBoundingClientRect().width / list.getBoundingClientRect().width : 0;
    });
    assert(gridEditWidth > 0.9, 'editing a grid card expands the editor across the full grid width');
    await page.locator('.edit-buttons button[type="button"]').click();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="bookmark-item"]');
    assertEqual(await page.locator('[data-testid="bookmark-list"]').getAttribute('data-view'), 'grid', 'bookmark grid persists after reload');
    await page.click('[data-testid="bookmark-view-list"]');
    assertEqual(await page.locator('[data-testid="bookmark-list"]').getAttribute('data-view'), 'list', 'bookmark view returns to list');
    await page.click('[data-testid="tab-reading"]');
    assertEqual(await page.locator('.reading-list').getAttribute('data-view'), 'list', 'default reading view is list');
    await page.click('[data-testid="reading-view-grid"]');
    assert((await page.locator('.reading-list').getAttribute('class')).includes('is-grid'), 'reading grid class applied');
    assertEqual(await page.locator('.reading-list').evaluate((el) => getComputedStyle(el).display), 'grid', 'reading list becomes CSS grid');
    await page.click('[data-testid="reading-view-list"]');
    ok('list (default) and grid display modes work and persist for bookmarks and reading list');
    await ctx.close();
  }

  // 4.3 Hidden items, optional password gate and auto-expiring items ---------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
    const page = await ctx.newPage();
    trackPage(page, 'privacy', errors);
    await boot(page);
    await addBookmark(page, { url: 'visible.example.com/a', title: 'Visible Book', tags: 'pub' });
    await page.fill('[data-testid="bookmark-url"]', 'secret.example.com/a');
    await openBookmarkDetails(page);
    await page.fill('[data-testid="bookmark-title"]', 'Secret Book');
    await page.fill('[data-testid="bookmark-tags"]', 'vault');
    await page.check('[data-testid="bookmark-hidden"]');
    await page.click('[data-testid="bookmark-submit"]');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Visible Book')) &&
      ![...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Secret Book')),
    );
    assertEqual(await bookmarkCount(page), 1, 'hidden bookmark is excluded from the normal list');
    assertEqual(await page.locator('.stat-value').allTextContents(), ['01', '00', '00', '01'], 'hidden bookmark is excluded from normal stats and tags');
    assert((await page.locator('[data-testid="private-toggle"]:visible').innerText()).includes('(1)'), 'hidden count is shown without revealing content');

    await page.click('[data-testid="tab-reading"]');
    await page.fill('[data-testid="reading-url"]', 'secret.example.com/read');
    await openReadingDetails(page);
    await page.fill('[data-testid="reading-title"]', 'Hidden Read');
    await page.fill('[data-testid="reading-tags"]', 'secretread');
    await page.check('[data-testid="reading-hidden"]');
    await page.click('[data-testid="reading-submit"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-item"]').length === 0);
    assertEqual(await page.locator('.stat-value').allTextContents(), ['01', '00', '00', '01'], 'hidden reading item is excluded from stats');

    // Tags from hidden items are unified with normal tags; individual tags can be hidden.
    await page.click('[data-testid="tab-bookmarks"]');
    let tagChips = await page.locator('[data-testid="tag-chip"]').allTextContents();
    assert(tagChips.some((text) => text.includes('#pub')) && tagChips.some((text) => text.includes('#vault')), 'normal and hidden item tags are unified in tag filters');
    await page.click('[data-testid="open-settings"]');
    const vaultToggle = page.locator('[data-testid="tag-hide-toggle"][data-tag="vault"]');
    assertEqual(await vaultToggle.count(), 1, 'tag visibility control exists in settings');
    await vaultToggle.click();
    await page.waitForFunction(() => document.querySelector('[data-testid="tag-hide-toggle"][data-tag="vault"]')?.getAttribute('aria-pressed') === 'true');
    await page.click('[data-testid="settings-close"]');
    tagChips = await page.locator('[data-testid="tag-chip"]').allTextContents();
    assert(!tagChips.some((text) => text.includes('#vault')), 'hidden tag is removed from normal tag filters');
    await openBookmarkDetails(page);
    const normalSuggestions = await page.locator('[data-testid="tag-suggest"]:visible').allTextContents();
    assert(!normalSuggestions.some((text) => text.includes('vault')), 'hidden tag is removed from normal tag suggestions');
    await page.click('[data-testid="private-toggle"]:visible');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Secret Book')),
    );
    assert((await page.locator('[data-testid="bookmark-item"]:visible .tag').allTextContents()).some((text) => text.includes('vault')), 'hidden tag is visible in private view');
    assert((await page.locator('[data-testid="tag-chip"]:visible').allTextContents()).some((text) => text.includes('#vault')), 'hidden tag filter is available in private view');
    await page.click('[data-testid="private-toggle"]:visible');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Visible Book')),
    );
    await page.click('[data-testid="open-settings"]');
    await page.locator('[data-testid="tag-hide-toggle"][data-tag="vault"]').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="tag-hide-toggle"][data-tag="vault"]')?.getAttribute('aria-pressed') === 'false');
    await page.click('[data-testid="settings-close"]');
    tagChips = await page.locator('[data-testid="tag-chip"]').allTextContents();
    assert(tagChips.some((text) => text.includes('#vault')), 'unhidden tag returns to normal tag filters');
    const detailsSummary = page.locator('[data-testid="bookmark-details"] summary');
    if (await page.locator('[data-testid="bookmark-details"]').evaluate((el) => el.open)) await detailsSummary.click();
    ok('normal + hidden item tags are unified; individual tags can be hidden/shown and stay visible in private view/settings');

    // Without protection, private view opens directly.
    await page.click('[data-testid="tab-reading"]');
    await page.click('[data-testid="private-toggle"]:visible');
    await page.waitForSelector('[data-testid="reading-item"]:visible');
    assert((await page.locator('[data-testid="reading-item"]:visible').innerText()).includes('Hidden Read'), 'private reading item shown in private view');
    await page.click('[data-testid="tab-bookmarks"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item-title"]').length === 1);
    assert((await page.locator('[data-testid="bookmark-item-title"]:visible').innerText()).includes('Secret Book'), 'private bookmark shown in private view');
    await page.click('[data-testid="private-toggle"]:visible');
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Visible Book')),
    );
    ok('hidden bookmarks and reading items are excluded from normal UI and viewable without protection');

    // Optional password gate.
    await page.click('[data-testid="open-settings"]');
    await page.fill('[data-testid="privacy-new-password"]', 'vault-pass');
    await page.fill('[data-testid="privacy-confirm-password"]', 'vault-pass');
    await page.click('[data-testid="privacy-set-password"]');
    await page.waitForSelector('[data-testid="privacy-message"]');
    assert((await page.locator('[data-testid="privacy-biometric-toggle"]').innerText()).includes('パスキー'), 'optional passkey button is present');
    await page.click('[data-testid="settings-close"]');
    assert((await page.locator('[data-testid="private-toggle"]:visible').innerText()).includes('ロック中'), 'private toggle locks after password is set');
    await page.click('[data-testid="private-toggle"]:visible');
    await page.waitForSelector('[data-testid="private-unlock"]');
    await page.fill('[data-testid="private-password"]', 'wrong-pass');
    await page.click('[data-testid="private-unlock-submit"]');
    await page.waitForSelector('[data-testid="private-unlock-error"]');
    assertEqual(await page.locator('[data-testid="bookmark-item-title"]:visible').innerText().then((t) => t.includes('Secret Book')), false, 'wrong password keeps hidden items locked');
    await page.fill('[data-testid="private-password"]', 'vault-pass');
    await page.click('[data-testid="private-unlock-submit"]');
    await page.waitForSelector('[data-testid="private-unlock"]', { state: 'detached', timeout: 10_000 });
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Secret Book')),
    );
    await page.click('[data-testid="tab-reading"]');
    assert((await page.locator('[data-testid="reading-item"]:visible').innerText()).includes('Hidden Read'), 'private view stays unlocked across tabs');
    await page.click('[data-testid="private-toggle"]:visible');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-item"]').length === 0);
    assert((await page.locator('[data-testid="private-toggle"]:visible').innerText()).includes('ロック中'), 'leaving private view re-locks it');
    ok('password protection gates private view on every entry and re-locks when left');

    // Critical removal is double-click armed.
    await page.click('[data-testid="open-settings"]');
    await page.click('[data-testid="privacy-remove-password"]');
    assert((await page.locator('[data-testid="privacy-remove-password"]').innerText()).includes('もう一度押して'), 'removing password requires a second click');
    await page.waitForTimeout(150);
    assert((await page.locator('[data-testid="privacy-biometric-toggle"]').isVisible()), 'settings stay open after first click');
    await page.click('[data-testid="privacy-remove-password"]');
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="privacy-message"]')?.textContent?.includes('パスワード保護を解除'),
    );
    await page.click('[data-testid="settings-close"]');
    await page.click('[data-testid="tab-bookmarks"]');
    await page.click('[data-testid="private-toggle"]:visible');
    await page.waitForSelector('[data-testid="private-unlock"]', { state: 'detached' }).catch(() => {});
    await page.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Secret Book')),
    );
    await page.click('[data-testid="private-toggle"]:visible');
    ok('critical password removal requires double confirmation');

    // Auto-erase works for ordinary (non-hidden) items via the same expiry metadata.
    const expiryAt = Date.now() + 2_500;
    const expiryBackup = writeJsonFile('expiry-backup.json', {
      format: 'neonmark-backup',
      version: 1,
      exportedAt: Date.now(),
      bookmarks: [
        {
          url: 'https://ephemeral.example.com/book',
          title: 'Ephemeral Book',
          tags: ['temp'],
          createdAt: Date.now(),
          hidden: false,
          expiresAt: expiryAt,
        },
      ],
      reading: [
        {
          url: 'https://ephemeral.example.com/read',
          title: 'Ephemeral Read',
          tags: [],
          addedAt: Date.now(),
          completedAt: null,
          hidden: false,
          expiresAt: expiryAt,
        },
      ],
    });
    await page.click('[data-testid="open-settings"]');
    await page.setInputFiles('[data-testid="backup-import-file"]', expiryBackup);
    await page.waitForSelector('[data-testid="backup-import-run"]');
    await page.click('[data-testid="backup-import-run"]');
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="import-message"]')?.textContent?.includes('ブックマーク 1 件、リーディング 1 件'),
    );
    await page.click('[data-testid="settings-close"]');
    await page.waitForSelector('[data-testid="bookmark-item"]:visible', { timeout: 5000 });
    assert((await page.locator('[data-testid="bookmark-item"]:visible', { hasText: 'Ephemeral Book' }).innerText()).includes('Ephemeral Book'), 'timed bookmark appears before expiry');
    await page.waitForFunction(
      () => ![...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Ephemeral Book')),
      null,
      { timeout: 10_000 },
    );
    await page.click('[data-testid="tab-reading"]');
    await page.waitForFunction(
      () => ![...document.querySelectorAll('[data-testid="reading-item-title"]')].some((el) => el.textContent?.includes('Ephemeral Read')),
      null,
      { timeout: 10_000 },
    );
    assert((await page.locator('[data-testid="bookmark-item"]:visible').count()) === 0, 'reading tab has no normal bookmark DOM visible');
    await page.click('[data-testid="tab-bookmarks"]');
    assertEqual(await bookmarkCount(page), 1, 'expired bookmark is auto-erased while ordinary hidden/normal items remain');
    ok('timed items auto-erase after expiry even for normal (non-hidden) display');
    await ctx.close();
  }

  // 4.4 Backup (plain, encrypted auto/custom), restore, browser import/export -
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
    const page = await ctx.newPage();
    trackPage(page, 'backup-source', errors);
    await boot(page);
    await addBookmark(page, { url: 'backup.example.com/plain', title: 'Backup Plain', tags: 'backup, tag' });
    await page.fill('[data-testid="bookmark-url"]', 'hidden-backup.example.com/a');
    await openBookmarkDetails(page);
    await page.fill('[data-testid="bookmark-title"]', 'Hidden Backup');
    await page.fill('[data-testid="bookmark-tags"]', 'secret');
    await page.check('[data-testid="bookmark-hidden"]');
    await page.click('[data-testid="bookmark-submit"]');
    await page.click('[data-testid="tab-reading"]');
    await page.fill('[data-testid="reading-url"]', 'backup.example.com/read');
    await openReadingDetails(page);
    await page.fill('[data-testid="reading-title"]', 'Backup Read');
    await page.fill('[data-testid="reading-tags"]', 'readtag');
    await page.click('[data-testid="reading-submit"]');
    await page.waitForSelector('[data-testid="reading-item"]:visible');
    await page.click('[data-testid="reading-action-toggle"]:visible');
    await page.waitForFunction(() => document.querySelector('[data-testid="stat-done"]')?.textContent === '01');
    await page.click('[data-testid="tab-bookmarks"]');
    await page.click('[data-testid="open-settings"]');
    await page.waitForSelector('[data-testid="settings-overlay"]');

    // Plain backup
    const [plainDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="backup-export"]'),
    ]);
    const plainPath = path.join(TMP, 'neonmark-plain-e2e.json');
    await plainDownload.saveAs(plainPath);
    const plain = JSON.parse(readFileSync(plainPath, 'utf8'));
    assertEqual(plain.format, 'neonmark-backup', 'plain backup format marker');
    assertEqual(plain.bookmarks.length, 2, 'plain backup includes bookmarks');
    assertEqual(plain.reading.length, 1, 'plain backup includes reading list');
    assertEqual(plain.bookmarks.find((item) => item.title === 'Hidden Backup')?.hidden, true, 'backup preserves hidden flag');
    assertEqual(plain.reading[0].tags, ['readtag'], 'backup preserves reading tags');
    assert(typeof plain.reading[0].completedAt === 'number', 'backup preserves completed timestamp');
    assert((await page.locator('[data-testid="backup-message"]').innerText()).includes('平文'), 'plain export confirmation');
    ok('plain JSON backup includes bookmarks, hidden flags, reading tags and completion state');

    // Encrypted backup with auto-generated password
    await page.click('[data-testid="backup-mode-encrypted"]');
    await page.click('[data-testid="backup-password-auto"]');
    const [autoDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="backup-export"]'),
    ]);
    const autoPath = path.join(TMP, 'neonmark-auto-encrypted-e2e.json');
    await autoDownload.saveAs(autoPath);
    const autoEnvelope = JSON.parse(readFileSync(autoPath, 'utf8'));
    assertEqual(autoEnvelope.format, 'neonmark-encrypted-backup', 'encrypted backup format marker');
    assertEqual(autoEnvelope.kdf, 'PBKDF2-SHA256', 'encrypted backup uses PBKDF2-SHA256');
    assertEqual(autoEnvelope.version, 2, 'encrypted backup uses the v2 authenticated envelope');
    assert(autoEnvelope.iterations >= 600_000, 'encrypted backup uses 600k+ PBKDF2 iterations');
    assert(autoEnvelope.iterations >= 100_000, 'encrypted backup uses a high PBKDF2 iteration count');
    assert(typeof autoEnvelope.ciphertext === 'string' && autoEnvelope.ciphertext.length > 100, 'encrypted backup has ciphertext');
    const autoRaw = JSON.stringify(autoEnvelope);
    assert(!autoRaw.includes('Backup Plain') && !autoRaw.includes('backup.example.com') && !autoRaw.includes('readtag'), 'encrypted backup contains no plaintext titles, URLs or tags');
    await page.waitForSelector('[data-testid="backup-generated-password"] code');
    const autoPassword = (await page.locator('[data-testid="backup-generated-password"] code').innerText()).trim();
    assert(/^[A-Za-z0-9]{4}(?:-[A-Za-z0-9]{4}){4}$/.test(autoPassword), 'auto-generated backup password has 20 unambiguous chars in groups');
    ok('encrypted backup uses PBKDF2-SHA256 + AES-GCM and auto-generates a strong password');

    // Encrypted backup with a custom password
    await page.click('[data-testid="backup-password-custom"]');
    await page.fill('[data-testid="backup-custom-password"]', 'custom-backup-pass');
    const [customDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="backup-export"]'),
    ]);
    const customPath = path.join(TMP, 'neonmark-custom-encrypted-e2e.json');
    await customDownload.saveAs(customPath);
    const customEnvelope = JSON.parse(readFileSync(customPath, 'utf8'));
    assertEqual(customEnvelope.format, 'neonmark-encrypted-backup', 'custom-password backup is encrypted');
    assert(!JSON.stringify(customEnvelope).includes('Backup Plain'), 'custom-password backup hides plaintext');
    assertEqual(await page.locator('[data-testid="backup-generated-password"]').count(), 0, 'custom password is not echoed into generated password display');
    ok('custom backup password produces an encrypted backup without storing the password');

    // Browser HTML export
    const [htmlDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="browser-export"]'),
    ]);
    const htmlPath = path.join(TMP, 'neonmark-browser-export-e2e.html');
    await htmlDownload.saveAs(htmlPath);
    const exportedHtml = readFileSync(htmlPath, 'utf8');
    assert(exportedHtml.startsWith('<!DOCTYPE NETSCAPE-Bookmark-file-1>'), 'browser export uses Netscape bookmark HTML');
    assert(exportedHtml.includes('HREF="https://backup.example.com/plain"'), 'browser export contains bookmark URL');
    assert(exportedHtml.includes('HREF="https://hidden-backup.example.com/a"'), 'browser export includes backup items');
    assert(exportedHtml.includes('BABEL NEST Reading List') && exportedHtml.includes('HREF="https://backup.example.com/read"'), 'browser export includes reading list folder');
    assert(exportedHtml.includes('TAGS="readtag"'), 'browser export carries tags');
    ok('BABEL NEST bookmarks and reading list export as browser-importable HTML');
    await ctx.close();

    // Restore from auto-password encrypted backup + browser HTML import
    const restoreCtx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, acceptDownloads: true });
    const restore = await restoreCtx.newPage();
    trackPage(restore, 'backup-restore', errors);
    await boot(restore);
    await restore.click('[data-testid="open-settings"]');
    await restore.waitForSelector('[data-testid="settings-overlay"]');
    await restore.setInputFiles('[data-testid="backup-import-file"]', autoPath);
    await restore.waitForSelector('[data-testid="backup-import-run"]');
    assert((await restore.locator('[data-testid="settings-overlay"]').innerText()).includes('暗号化バックアップ'), 'encrypted backup type detected');
    await restore.fill('[data-testid="backup-import-password"]', 'definitely-wrong');
    await restore.click('[data-testid="backup-import-run"]');
    await restore.waitForSelector('[data-testid="import-error"]');
    assert((await restore.locator('[data-testid="import-error"]').innerText()).includes('パスワードが違う'), 'wrong backup password rejected');
    await restore.fill('[data-testid="backup-import-password"]', autoPassword);
    await restore.click('[data-testid="backup-import-run"]');
    await restore.waitForFunction(() =>
      document.querySelector('[data-testid="import-message"]')?.textContent?.includes('ブックマーク 2 件、リーディング 1 件'),
    );

    // Browser HTML import (Netscape format with tags and an unsafe scheme that must be skipped)
    mkdirSync(TMP, { recursive: true });
    const sampleBrowserPath = path.join(TMP, 'browser-sample-e2e.html');
    writeFileSync(
      sampleBrowserPath,
      [
        '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
        '<DL><p>',
        '<DT><A HREF="https://browser-a.example.com/x" ADD_DATE="1700000000" TAGS="frombrowser,import">Browser A</A>',
        '<DT><A HREF="javascript:alert(1)" ADD_DATE="1700000000">Unsafe</A>',
        '<DT><A HREF="https://browser-b.example.com/y" ADD_DATE="1700000000">Browser B</A>',
        '</DL><p>',
      ].join('\n'),
    );
    await restore.setInputFiles('[data-testid="browser-import-file"]', sampleBrowserPath);
    await restore.waitForFunction(() =>
      document.querySelector('[data-testid="import-message"]')?.textContent?.includes('ブラウザのブックマークHTMLから 2 件'),
    );
    await restore.click('[data-testid="settings-close"]');
    await restore.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 3);
    const restoredTitles = await bookmarkTitles(restore);
    assert(restoredTitles.includes('Backup Plain') && restoredTitles.includes('Browser A') && restoredTitles.includes('Browser B'), 'encrypted backup + browser HTML items imported');
    assert(!restoredTitles.some((title) => title.includes('Unsafe')), 'javascript: bookmark import is rejected');
    const browserARow = restore.locator('[data-testid="bookmark-item"]', { hasText: 'Browser A' });
    assert((await browserARow.innerText()).includes('frombrowser') && (await browserARow.innerText()).includes('import'), 'Netscape TAGS become BABEL NEST tags');
    assertEqual(await bookmarkCount(restore), 3, 'hidden backup item stays hidden after restore');
    assertEqual((await restore.locator('.stat-value').allTextContents())[0], '03', 'restored normal bookmark count excludes hidden item');
    await restore.click('[data-testid="private-toggle"]:visible');
    await restore.waitForFunction(() =>
      [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Hidden Backup')),
    );
    await restore.click('[data-testid="private-toggle"]:visible');
    await restore.click('[data-testid="tab-reading"]');
    await restore.waitForSelector('[data-testid="reading-item"]:visible');
    assert((await restore.locator('[data-testid="reading-item"]:visible').innerText()).includes('Backup Read'), 'restored reading item present');
    assert((await restore.locator('[data-testid="reading-item"]:visible').innerText()).includes('readtag'), 'restored reading tags present');
    assert((await restore.locator('[data-testid="reading-item"]:visible').innerText()).includes('未読に戻す'), 'restored reading completion state');
    ok('auto-password encrypted backup restores hidden items, reading tags/completion; browser HTML import works');
    await restoreCtx.close();

    // Custom-password encrypted backup restore
    const customCtx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
    const customPage = await customCtx.newPage();
    trackPage(customPage, 'backup-custom-restore', errors);
    await boot(customPage);
    await customPage.click('[data-testid="open-settings"]');
    await customPage.setInputFiles('[data-testid="backup-import-file"]', customPath);
    await customPage.fill('[data-testid="backup-import-password"]', 'custom-backup-pass');
    await customPage.click('[data-testid="backup-import-run"]');
    await customPage.waitForFunction(() =>
      document.querySelector('[data-testid="import-message"]')?.textContent?.includes('ブックマーク 2 件、リーディング 1 件'),
    );
    await customPage.click('[data-testid="settings-close"]');
    await customPage.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 1);
    assert((await bookmarkTitles(customPage))[0].includes('Backup Plain'), 'custom-password encrypted backup decrypts with the chosen password');
    ok('custom-password encrypted backup decrypts with that password');
    await customCtx.close();

    // Legacy v1 encrypted backup (no AAD) still decrypts after the v2 KDF/AAD upgrade.
    const legacyPath = writeJsonFile('legacy-v1-encrypted-backup.json', await makeLegacyV1Backup());
    const legacyCtx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
    const legacyPage = await legacyCtx.newPage();
    trackPage(legacyPage, 'backup-legacy-restore', errors);
    await boot(legacyPage);
    await legacyPage.click('[data-testid="open-settings"]');
    await legacyPage.setInputFiles('[data-testid="backup-import-file"]', legacyPath);
    await legacyPage.fill('[data-testid="backup-import-password"]', 'legacy-pass-123');
    await legacyPage.click('[data-testid="backup-import-run"]');
    await legacyPage.waitForFunction(() =>
      document.querySelector('[data-testid="import-message"]')?.textContent?.includes('ブックマーク 1 件'),
    );
    await legacyPage.click('[data-testid="settings-close"]');
    await legacyPage.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 1);
    assert((await bookmarkTitles(legacyPage))[0].includes('Legacy V1 Backup'), 'legacy v1 encrypted backup restores');
    ok('legacy v1 encrypted backups remain restorable after v2 AAD/KDF upgrade');
    await legacyCtx.close();
  }

  // 4.5 Share URLs from both libraries (short links are custom-domain opt-in)
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
    await ctx.addInitScript(() => {
      window.__sharedUrls = [];
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data) => {
          window.__sharedUrls.push(data && data.url);
        },
      });
    });
    const page = await ctx.newPage();
    trackPage(page, 'share', errors);
    await boot(page);
    await addBookmark(page, {
      url: 'https://share.example.com/article?secret=1',
      title: 'Share Target',
      tags: 'share',
    });
    await page.click('[data-testid="bookmark-share"]');
    await page.waitForSelector('[data-testid="share-dialog"]');
    assertEqual(await page.locator('[data-testid="share-qr"]').getAttribute('data-qr-text'), 'https://share.example.com/article?secret=1', 'share dialog shows a QR code for the URL');
    assertEqual((await page.locator('[data-testid="share-url"]').innerText()).trim(), 'https://share.example.com/article?secret=1', 'share dialog shows the URL');
    const [qrDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="share-save-png"]'),
    ]);
    assert(qrDownload.suggestedFilename().endsWith('.png'), 'QR image can be saved as PNG');
    await page.click('[data-testid="share-native"]');
    await page.waitForFunction(() => window.__sharedUrls.length === 1);
    const sharedBookmark = await page.evaluate(() => window.__sharedUrls[0]);
    assertEqual(sharedBookmark, 'https://share.example.com/article?secret=1', 'bookmark share uses the original URL by default');
    await page.click('[data-testid="share-close"]');

    const disabledShortener = await fetch(`${BASE}/neonmark/s`, {
      method: 'POST',
      headers: { origin: BASE, 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://share.example.com/disabled' }),
    });
    assertEqual(disabledShortener.status, 404, 'shortener is disabled unless opted in on a custom domain');

    await page.click('[data-testid="tab-reading"]');
    await addReading(page, { url: 'https://share.example.com/read?q=2', title: 'Shared Read' });
    await page.click('[data-testid="reading-share"]');
    await page.waitForSelector('[data-testid="share-dialog"]');
    assertEqual(await page.locator('[data-testid="share-qr"]').getAttribute('data-qr-text'), 'https://share.example.com/read?q=2', 'reading share QR uses the item URL');
    await page.click('[data-testid="share-native"]');
    await page.waitForFunction(() => window.__sharedUrls.length === 2);
    const sharedReading = await page.evaluate(() => window.__sharedUrls[1]);
    assertEqual(sharedReading, 'https://share.example.com/read?q=2', 'reading share uses the original URL by default');
    await page.click('[data-testid="share-close"]');
    ok('bookmark and reading share original URLs by default; shortener is custom-domain opt-in');
    await ctx.close();
  }

  // 4.6 Mobile reload starts at the top instead of under the sticky header ---
  {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    trackPage(page, 'mobile-reload', errors);
    await boot(page);
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
      page.click('[data-testid="reload-app"]'),
    ]);
    await page.waitForSelector('[data-testid="bookmark-url"]');
    const searchClearance = async (testId) =>
      page.evaluate((id) => {
        const input = document.querySelector(`[data-testid="${id}"]`);
        const glyph = input?.closest('.search-box')?.querySelector('.search-glyph');
        if (!input || !glyph) return { pad: 0, iconRight: 999 };
        return {
          pad: parseFloat(getComputedStyle(input).paddingLeft),
          iconRight: glyph.getBoundingClientRect().right - input.getBoundingClientRect().left,
        };
      }, testId);
    const bookmarkSearch = await searchClearance('bookmark-search');
    assert(bookmarkSearch.pad >= bookmarkSearch.iconRight + 4, 'bookmark search text clears the icon');
    await page.click('[data-testid="tab-reading"]');
    const readingSearch = await searchClearance('reading-search');
    assert(readingSearch.pad >= readingSearch.iconRight + 4, 'reading search text clears the icon');
    await page.click('[data-testid="tab-bookmarks"]');
    for (let i = 0; i < 10; i += 1) {
      await addBookmark(page, { url: `https://reload.example.com/${i}`, title: `Reload Item ${i}` });
    }
    assert((await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)) > 120, 'mobile page is scrollable');
    await page.evaluate(() => scrollTo(0, 90));
    assert((await page.evaluate(() => scrollY)) > 0, 'mobile page scrolled before reload');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="bookmark-item"]');
    await page.waitForFunction(() => scrollY === 0);
    const layout = await page.evaluate(() => {
      const top = document.querySelector('[data-testid="app-topbar"]').getBoundingClientRect();
      const stats = document.querySelector('.stats').getBoundingClientRect();
      const tabs = document.querySelector('.tabs').getBoundingClientRect();
      return {
        scrollRestoration: history.scrollRestoration,
        topBottom: top.bottom,
        statsTop: stats.top,
        tabsTop: tabs.top,
      };
    });
    assertEqual(layout.scrollRestoration, 'manual', 'history scroll restoration is disabled');
    assert(layout.statsTop >= layout.topBottom - 1, 'stats are not hidden under the header after reload');
    assert(layout.tabsTop >= layout.topBottom - 1, 'tabs are not clipped under the header after reload');
    ok('mobile reload starts at the top; sticky header no longer covers stats or tabs');
    await ctx.close();
  }

  // 4.7 PC extension deep links and Android share target --------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
    const page = await ctx.newPage();
    trackPage(page, 'deep-link', errors);
    await boot(page);

    const readingUrl = 'https://extension.example.com/read?x=1';
    await page.goto(
      `${BASE}/#add?url=${encodeURIComponent(readingUrl)}&title=Ext%20Read&target=reading&tags=later`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.waitForSelector('[data-testid="reading-url"]:visible');
    await page.waitForFunction(
      (expected) => document.querySelector('[data-testid="reading-url"]')?.value === expected,
      readingUrl,
    );
    assertEqual(await page.inputValue('[data-testid="reading-title"]'), 'Ext Read', 'extension deep link fills the reading title');
    assertEqual(await page.inputValue('[data-testid="reading-tags"]'), 'later', 'extension deep link fills the reading tags');
    assertEqual(await page.evaluate(() => location.hash), '', 'deep-link hash is cleared after parsing');
    await page.click('[data-testid="reading-submit"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="reading-item"]').length === 1);

    await page.goto(
      `${BASE}/#add?text=${encodeURIComponent('Shared Book https://extension.example.com/book')}&target=bookmark`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.waitForSelector('[data-testid="bookmark-url"]:visible');
    await page.waitForFunction(
      () => document.querySelector('[data-testid="bookmark-url"]')?.value === 'https://extension.example.com/book',
    );
    assertEqual(await page.inputValue('[data-testid="bookmark-title"]'), 'Shared Book', 'text share extracts URL and title');
    assertEqual(await page.evaluate(() => location.hash), '', 'bookmark deep-link hash is cleared');
    await page.click('[data-testid="bookmark-submit"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 1);
    const autoSaveUrl = 'https://extension.example.com/auto';
    await page.goto(
      `${BASE}/#save?url=${encodeURIComponent(autoSaveUrl)}&title=Auto%20Save&target=bookmark&tags=${encodeURIComponent('仕事，ＡＢＣ')}`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.waitForFunction(() => document.documentElement.dataset.saveResult === 'ok', null, { timeout: 10000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 2);
    assertEqual(await page.evaluate(() => location.hash), '', '#save hash is cleared');
    const autoRow = page.locator('[data-testid="bookmark-item"]', { hasText: 'Auto Save' });
    const autoTags = await autoRow.locator('.tag').allTextContents();
    assert(autoTags.includes('仕事') && autoTags.includes('abc'), 'full-width comma and full-width tag text are normalized');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => (document.documentElement.dataset.tags || '').includes('仕事'), null, { timeout: 10000 });
    assert((await page.evaluate(() => document.documentElement.dataset.tags || '')).includes('仕事'), 'visible tags are exposed for extension reuse');
    await page.goto(
      `${BASE}/#save?url=${encodeURIComponent('https://extension.example.com/private')}&title=Hidden%20Auto&target=bookmark&hidden=1&expires=1`,
      { waitUntil: 'domcontentloaded' },
    );
    await page.waitForFunction(() => document.documentElement.dataset.saveResult === 'ok', null, { timeout: 10000 });
    assertEqual(await page.locator('[data-testid="bookmark-item"]', { hasText: 'Hidden Auto' }).count(), 0, 'hidden auto-save is excluded from normal view');
    await page.click('[data-testid="private-toggle"]:visible');
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="bookmark-item-title"]')].some((el) => el.textContent?.includes('Hidden Auto')));
    const hiddenRow = page.locator('[data-testid="bookmark-item"]', { hasText: 'Hidden Auto' });
    assert((await hiddenRow.innerText()).includes('非表示') && (await hiddenRow.innerText()).includes('自動消去'), 'hidden + expiry flags are shown for auto-saved item');
    await page.click('[data-testid="private-toggle"]:visible');
    ok('extension deep links prefill or auto-save items; full-width tags, tag reuse, hidden and expiry work locally');
    await ctx.close();
  }

  {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await ctx.newPage();
    trackPage(page, 'share-target', errors);
    await boot(page);
    await page.waitForFunction(
      async () => {
        if (!('serviceWorker' in navigator)) return false;
        const registration = await navigator.serviceWorker.ready;
        return registration.active?.state === 'activated' && Boolean(navigator.serviceWorker.controller);
      },
      null,
      { timeout: 20_000 },
    );
    await page.waitForFunction(
      () => document.querySelector('[data-testid="app-topbar"]')?.getAttribute('data-offline-ready') === 'true',
    );
    await ctx.setOffline(true);
    const sharedUrl = 'https://shared.example.com/android?x=1';
    await page.evaluate(
      ({ url, title }) => {
        const form = document.createElement('form');
        form.method = 'POST';
        form.action = '/share-target';
        form.enctype = 'multipart/form-data';
        for (const [name, value] of [
          ['url', url],
          ['title', title],
          ['text', ''],
        ]) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = name;
          input.value = value;
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
      },
      { url: sharedUrl, title: 'Shared From Android' },
    );
    await page.waitForFunction(
      (expected) => document.querySelector('[data-testid="bookmark-url"]')?.value === expected,
      sharedUrl,
      { timeout: 15_000 },
    );
    assertEqual(await page.inputValue('[data-testid="bookmark-title"]'), 'Shared From Android', 'share target fills title');
    assertEqual(await page.evaluate(() => location.hash), '', 'share target hash clears after parsing');
    await page.click('[data-testid="bookmark-submit"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="bookmark-item"]').length === 1);
    await ctx.setOffline(false);
    ok('Android share-target POST is handled locally by the Service Worker while offline');
    await ctx.close();
  }

  // Factory reset: collapsed by default, 3-click arming, yellow warning UI.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 1000 }, colorScheme: 'dark' });
    const page = await ctx.newPage();
    trackPage(page, 'factory-reset', errors);
    await boot(page);
    await addBookmark(page, { url: 'https://reset.example.com/a', title: 'Reset Me', tags: 'reset' });
    await page.click('[data-testid="open-settings"]');
    await page.click('[data-testid="theme-light"]');
    await page.waitForTimeout(200);
    const resetDetails = page.locator('[data-testid="reset-details"]');
    assertEqual(await resetDetails.evaluate((element) => element.open), false, 'factory reset starts collapsed');
    await resetDetails.locator('summary').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="reset-details"]')?.open === true);
    const resetButton = page.locator('[data-testid="hidden-reset"]');
    const resetState = page.locator('[data-testid="reset-state"]');
    assertEqual((await resetState.innerText()).trim(), '重大な操作', 'reset warning starts at step 0');
    const resetLook = await resetButton.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        color: style.color,
        background: style.backgroundColor,
        border: style.borderTopColor,
        animation: getComputedStyle(element.closest('.danger-details').querySelector('.danger-section')).animationName,
      };
    });
    assertEqual(resetLook.background, 'rgb(245, 197, 66)', 'reset button uses warning yellow background');
    assertEqual(resetLook.border, 'rgb(245, 197, 66)', 'reset button has a yellow border');
    assertEqual(resetLook.color, 'rgb(21, 18, 10)', 'reset button uses black text on yellow');
    assert(resetLook.animation.includes('warning-pulse'), 'warning section uses the yellow pulse animation');
    await page.evaluate(() => localStorage.setItem('neonmark.sync.v1', JSON.stringify({ key: 'A'.repeat(43), cursor: 5 })));
    await resetButton.click();
    await page.waitForTimeout(180);
    assertEqual((await resetState.innerText()).trim(), '本当に初期化しますか？', 'first click changes warning text');
    assert(await resetButton.evaluate((el) => Boolean(el.parentElement?.classList.contains('is-shaking'))), 'reset button shakes on click');
    assertEqual(await resetButton.evaluate((el) => getComputedStyle(el).backgroundColor), 'rgb(217, 48, 37)', 'armed reset button turns danger red');
    assert((await page.locator('.danger-section').evaluate((el) => getComputedStyle(el).animationName)).includes('danger-pulse'), 'armed warning pulses red');
    assertEqual(await page.locator('[data-testid="settings-overlay"]').count(), 1, 'settings stays open after first click');
    await resetButton.click();
    assertEqual((await resetState.innerText()).trim(), '後悔しませんね？', 'second click changes warning text');
    assert((await page.locator('.danger-section').evaluate((el) => getComputedStyle(el).animationName)).includes('danger-deep-pulse'), 'final warning phase darkens and pulses');
    assert((await page.locator('[data-testid="settings-overlay"]').innerText()).includes('Reset') === false, 'reset remains unobtrusive');
    await Promise.all([
      page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 15_000 }),
      resetButton.click(),
    ]);
    await page.waitForSelector('[data-testid="bookmark-url"]', { timeout: 20_000 });
    await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
    assertEqual(await page.locator('[data-testid="bookmark-item"]').count(), 0, 'factory reset clears bookmarks');
    assertEqual(await page.locator('[data-testid="stat-bookmarks"]').textContent(), '00', 'factory reset restores empty stats');
    assertEqual(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((key) => key.startsWith('neonmark.') && key !== 'neonmark.device-id'),
      ),
      [],
      'factory reset removes neonmark settings/sync/view keys (only a fresh device id remains)',
    );
    assertEqual(await page.evaluate(() => localStorage.getItem('neonmark.sync.v1')), null, 'sync configuration is erased');
    assertEqual(await page.evaluate(() => document.documentElement.dataset.theme), 'dark', 'factory reset restores default theme');
    ok('initialization requires expand + 3 clicks; yellow warning/shake and sync/data erase work');
    await ctx.close();
  }

  assertEqual(errors, [], 'no console/page errors in Phase 4');
}

// ---------------------------------------------------------------------------

function stopServer() {
  if (!server) return;
  try {
    if (process.platform !== 'win32' && server.pid) process.kill(-server.pid, 'SIGTERM');
    else server.kill('SIGTERM');
  } catch {
    try {
      server.kill('SIGTERM');
    } catch {
      // already stopped
    }
  }
  server = null;
}

async function main() {
  log('BABEL NEST E2E verification');
  testBudget();
  await ensureServer();
  const browser = await chromium.launch();
  browsers.push(browser);
  try {
    await testPhase1(browser);
    const cameraAvailable = hasCommand('ffmpeg') && hasCommand('rsvg-convert');
    await testPhase2(browser, cameraAvailable);
    await testPhase3(browser);
    await testPhase4(browser);
  } finally {
    for (const item of browsers) {
      try {
        await item.close();
      } catch {
        // already closed
      }
    }
    stopServer();
  }
  log(`\nALL PASSED — ${passed} checks`);
}

main().catch((error) => {
  console.error('\nE2E FAILED:', error?.stack ?? error);
  stopServer();
  process.exitCode = 1;
});
