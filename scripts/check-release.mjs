#!/usr/bin/env node
/**
 * Lightweight consistency checks for versions, release artifacts, locale keys
 * and extension copies. No external dependencies; safe to run in CI.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let failures = 0;
let checks = 0;

function check(condition, message) {
  checks += 1;
  if (condition) {
    console.log(`  ok  ${message}`);
    return;
  }
  failures += 1;
  console.error(`FAIL  ${message}`);
}

function parseJson(file) {
  return JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(path.join(ROOT, file))).digest('hex');
}

// --- locales -----------------------------------------------------------------
const ja = parseJson('public/locales/ja.json');
const en = parseJson('public/locales/en.json');
const jaKeys = Object.keys(ja).sort();
const enKeys = Object.keys(en).sort();
check(JSON.stringify(jaKeys) === JSON.stringify(enKeys), 'ja.json and en.json have identical keys');
check(jaKeys.length > 0, `locales contain ${jaKeys.length} keys`);

const usedKeys = new Set();
for (const dir of ['src', 'src/lib', 'src/components']) {
  const full = path.join(ROOT, dir);
  if (!existsSync(full)) continue;
  for (const name of readdirSync(full)) {
    if (!name.endsWith('.ts') && !name.endsWith('.svelte')) continue;
    const text = readFileSync(path.join(full, name), 'utf8');
    for (const match of text.matchAll(/'([^'\n]*)'/g)) {
      if (/^k\d+$/.test(match[1])) usedKeys.add(match[1]);
    }
  }
}
const missingJa = [...usedKeys].filter((key) => !(key in ja)).sort();
const missingEn = [...usedKeys].filter((key) => !(key in en)).sort();
const unused = jaKeys.filter((key) => !usedKeys.has(key));
check(missingJa.length === 0 && missingEn.length === 0, `all referenced locale keys exist (missing: ${[...missingJa, ...missingEn].join(', ') || 'none'})`);
check(unused.length === 0, `no unused locale keys (${unused.slice(0, 10).join(', ') || 'none'})`);

// --- extension copies & manifests -------------------------------------------
for (const file of ['popup.html', 'popup.css', 'popup.js']) {
  const a = readFileSync(path.join(ROOT, 'extension', file), 'utf8');
  const b = readFileSync(path.join(ROOT, 'extension-firefox', file), 'utf8');
  check(a === b, `extension/${file} matches extension-firefox/${file}`);
}
const chromeManifest = parseJson('extension/manifest.json');
const firefoxManifest = parseJson('extension-firefox/manifest.json');
check(chromeManifest.version === firefoxManifest.version, `extension manifests share version ${chromeManifest.version}`);
check(/^\d+\.\d+\.\d+$/.test(chromeManifest.version), 'extension version is semver');

const popup = readFileSync(path.join(ROOT, 'extension', 'popup.js'), 'utf8');
const appUrlMatch = /const DEFAULT_APP_URL = '([^']+)'/.exec(popup);
check(Boolean(appUrlMatch), 'extension popup.js defines DEFAULT_APP_URL');
if (appUrlMatch) {
  const origin = new URL(appUrlMatch[1]).origin;
  for (const [name, manifest] of [['chrome', chromeManifest], ['firefox', firefoxManifest]]) {
    const hosts = manifest.host_permissions ?? [];
    check(hosts.some((host) => host === `${origin}/*`), `${name} manifest host_permissions covers the default app origin`);
  }
}

// --- release artifacts -------------------------------------------------------
const extVersion = chromeManifest.version;
const extensionZips = [
  [`releases/babel-nest-extension-${extVersion}.zip`, 'public/downloads/babel-nest-extension.zip', 'public/downloads/babel-nest-extension.zip.sha256'],
  [`releases/babel-nest-extension-firefox-${extVersion}.zip`, 'public/downloads/babel-nest-extension-firefox.zip', 'public/downloads/babel-nest-extension-firefox.zip.sha256'],
];
for (const [release, download, shaFile] of extensionZips) {
  check(existsSync(path.join(ROOT, release)), `${release} exists`);
  check(existsSync(path.join(ROOT, download)), `${download} exists`);
  if (existsSync(path.join(ROOT, release)) && existsSync(path.join(ROOT, download))) {
    const hash = sha256(release);
    check(sha256(download) === hash, `${download} matches ${release}`);
    if (existsSync(path.join(ROOT, shaFile))) {
      const recorded = readFileSync(path.join(ROOT, shaFile), 'utf8').trim().split(/\s+/)[0];
      check(recorded === hash, `${shaFile} matches artifact hash`);
    } else {
      check(false, `${shaFile} exists`);
    }
  }
}

const gradle = readFileSync(path.join(ROOT, 'extension-client/app/build.gradle.kts'), 'utf8');
const androidVersion = /versionName\s*=\s*"([^"]+)"/.exec(gradle)?.[1];
check(Boolean(androidVersion), 'Android versionName is defined');
if (androidVersion) {
  const releaseApk = `releases/babel-nest-client-${androidVersion}.apk`;
  const downloadApk = 'public/downloads/babel-nest-client.apk';
  check(existsSync(path.join(ROOT, releaseApk)), `${releaseApk} exists`);
  if (existsSync(path.join(ROOT, releaseApk)) && existsSync(path.join(ROOT, downloadApk))) {
    const hash = sha256(releaseApk);
    check(sha256(downloadApk) === hash, `${downloadApk} matches ${releaseApk}`);
    const shaPath = `${downloadApk}.sha256`;
    if (existsSync(path.join(ROOT, shaPath))) {
      const recorded = readFileSync(path.join(ROOT, shaPath), 'utf8').trim().split(/\s+/)[0];
      check(recorded === hash, `${shaPath} matches APK hash`);
    } else {
      check(false, `${shaPath} exists`);
    }
  }
  check(existsSync(path.join(ROOT, 'public/downloads/babel-nest-client-verification.txt')), 'Android AppVerifier text exists');
}

// Documentation mentions the current release names.
for (const doc of ['README.md', 'README.en.md', 'RELEASE_NOTES.md']) {
  const text = readFileSync(path.join(ROOT, doc), 'utf8');
  check(text.includes(`babel-nest-extension-${extVersion}.zip`), `${doc} mentions extension v${extVersion} artifact`);
  if (androidVersion) check(text.includes(`babel-nest-client-${androidVersion}.apk`), `${doc} mentions Android v${androidVersion} artifact`);
}
check(existsSync(path.join(ROOT, 'CHANGELOG.md')), 'CHANGELOG.md exists');

console.log(`\n${checks - failures}/${checks} release checks passed`);
if (failures > 0) process.exit(1);
