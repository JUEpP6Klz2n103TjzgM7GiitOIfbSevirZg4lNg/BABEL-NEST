import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function runPopup(browser, apiName, dir) {
  const context = await browser.newContext({ viewport: { width: 360, height: 760 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(
    ({ apiName }) => {
      const calls = { created: [], removed: [], requested: [], stored: [], closed: false };
      window.__calls = calls;
      window.close = () => {
        calls.closed = true;
      };
      let currentUrl = 'https://example.com/article';
      const saved = {
        language: 'ja',
        appUrl: 'https://neonmark.0146828345034550217931361949287.workers.dev',
        knownTags: ['dev', 'design'],
        tagsAt: Date.now(),
      };
      const api = {
        storage: {
          local: {
            get: async (defaults) => {
              const out = { ...defaults };
              for (const key of Object.keys(defaults)) {
                if (saved[key] !== undefined) out[key] = saved[key];
              }
              return out;
            },
            set: async (value) => {
              Object.assign(saved, value);
              calls.stored.push(value);
            },
          },
        },
        tabs: {
          query: async () => [{ url: currentUrl, title: 'Sample Article' }],
          create: async (options) => {
            calls.created.push(options);
            return { id: 42 };
          },
          remove: async (id) => {
            calls.removed.push(id);
          },
        },
        permissions: {
          contains: async () => true,
          request: async (req) => {
            calls.requested.push(req);
            return true;
          },
        },
        scripting: {
          executeScript: async () => [{ result: 'ok' }],
        },
      };
      window[apiName] = api;
    },
    { apiName },
  );
  await page.goto(pathToFileURL(path.join(ROOT, dir, 'popup.html')).href);
  await page.waitForTimeout(200);

  assert.equal(await page.evaluate(() => document.documentElement.lang), 'ja', `${dir}: defaults to Japanese`);
  assert.equal(await page.locator('#submit').innerText(), 'BABEL NESTに追加', `${dir}: Japanese submit label`);

  await page.locator('details.settings summary').click();
  await page.selectOption('#language', 'en');
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  assert.equal(await page.locator('#submit').innerText(), 'Add to BABEL NEST', `${dir}: English submit label`);
  assert.equal(await page.locator('#title').evaluate((el) => el.previousElementSibling.textContent), 'Title');
  assert.equal(await page.locator('#expires option[value="60"]').innerText(), '1 hr');
  assert.deepEqual(await page.evaluate(() => window.__calls.stored), [{ language: 'en' }], `${dir}: language is persisted`);

  await page.fill('#url', 'https://example.com/article');
  await page.fill('#title', 'Sample Article');
  await page.fill('#tags', 'dev, later');
  await page.check('#hidden');
  await page.selectOption('#expires', '60');
  await page.click('#submit');
  await page.waitForFunction(() => window.__calls.created.length === 1);
  await page.waitForFunction(() => document.querySelector('#status')?.textContent === 'Saved', null, { timeout: 5000 });

  const calls = await page.evaluate(() => window.__calls);
  const created = new URL(calls.created[0].url);
  assert.equal(created.origin, 'https://neonmark.0146828345034550217931361949287.workers.dev');
  assert.equal(created.hash.startsWith('#save?'), true);
  const params = new URLSearchParams(created.hash.slice(6));
  assert.equal(params.get('url'), 'https://example.com/article');
  assert.equal(params.get('title'), 'Sample Article');
  assert.equal(params.get('target'), 'bookmark');
  assert.equal(params.get('tags'), 'dev, later');
  assert.equal(params.get('hidden'), '1');
  assert.equal(params.get('expires'), '60');
  assert.equal(calls.created[0].active, false, `${dir}: save happens in a background tab`);
  assert.equal(calls.removed.includes(42), true, `${dir}: background tab is closed after saving`);
  assert.equal(await page.locator('#status').innerText(), 'Saved');
  await context.close();
}

test('extension popups localize, persist language and build #save links (Chrome & Firefox mocks)', async () => {
  const browser = await chromium.launch();
  try {
    await runPopup(browser, 'chrome', 'extension');
    await runPopup(browser, 'browser', 'extension-firefox');
  } finally {
    await browser.close();
  }
});
