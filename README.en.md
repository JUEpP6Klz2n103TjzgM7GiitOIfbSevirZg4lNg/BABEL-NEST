# BABEL NEST

[日本語](README.md) | **English**

A local-first bookmark and reading-list PWA built with a Rust/Wasm core, IndexedDB and Yjs CRDT. It combines E2EE realtime sync on Cloudflare Durable Objects with one-time invite + OTP pairing, offline replay, encrypted backups, private/auto-expiring items, QR sharing, browser extensions and an Android share client.

> **Creation and implementation**  
> This project (source code, UI, tests, documentation and archived theme assets) was created and implemented by **opencode go**, model **`deepseek v4.1.flash 1214`**.

## Live app and downloads

- **PWA**: https://neonmark.0146828345034550217931361949287.workers.dev
- **Android client v2.5.0**: `releases/babel-nest-client-2.5.0.apk`
- **Chrome / Edge extension v1.7.0**: `releases/babel-nest-extension-1.7.0.zip`
- **Firefox extension v1.7.0 (Firefox 140+)**: `releases/babel-nest-extension-firefox-1.7.0.zip`
- **Themes archive**: [`themes/README.md`](themes/README.md) — retired experimental themes kept as reusable design assets
- **Japanese release notes**: [`RELEASE_NOTES.md`](RELEASE_NOTES.md)

The full long-form documentation is currently maintained in Japanese in [`README.md`](README.md). This English README covers the overview, setup, architecture, verification and distribution.

## Highlights

- **Local-first**: bookmarks and reading lists live in IndexedDB on the device; offline launch and edits work without a server
- **Rust/Wasm core**: URL validation/normalization, CRDT operations and metadata logic run in a compact Wasm module
- **E2EE realtime sync**: updates are encrypted on-device with AES-GCM and relayed through a Cloudflare Durable Object
- **One-time invite + OTP**: new devices join with a single-use invite link and a 6-digit code
- **Offline outbox**: edits made offline are queued in IndexedDB and sent automatically after reconnecting or restarting
- **Backups and migration**: plain/encrypted JSON backups (PBKDF2-SHA256 + AES-GCM) and Netscape bookmark HTML import/export
- **Private and temporary items**: hidden items stay out of normal UI/statistics/search; optional password/passkey lock and auto-expiration
- **Sharing**: share the original URL, display a QR code, and save the QR as PNG (short links are an opt-in custom-domain feature)
- **Browser extensions**: Chrome / Edge / Firefox popup saves the current tab via the same `#save?` flow
- **Android client**: share menu client for `#save?` automatic saving and external-link handoff to the default browser
- **PWA**: installable standalone app with Service Worker precaching, offline fallback and Android Web Share Target
- **Themes**: default / dark / light / pure black, custom color picker, system accent color (Material You where supported)
- **Languages**: Japanese / English switchable in PWA settings and in both browser extensions; the PWA translation dictionaries are precached for offline use

## Quick start

Requirements: Node.js 22 (`.nvmrc`), npm. Rust/wasm-pack are only needed when rebuilding the Wasm core; a prebuilt `src/lib/wasm/pkg/` is included.

```bash
npm install
npm run build:web
npm run cf:dev        # local Worker + Durable Objects + static assets at http://127.0.0.1:8788
```

`npm run dev` starts Vite only (no sync API). `npm run preview` serves the built `dist/` locally without Worker APIs.

## Verification

```bash
npm run check        # svelte-check
npm run test:core    # Rust unit tests (requires Rust toolchain)
npm run test:worker  # Worker / Durable Object / shortener tests
npm run test:e2e     # Playwright E2E (auto-starts wrangler dev)
npm audit
```

If Playwright browsers are not installed:

```bash
npx playwright install chromium
```

Current results for v1.0.0:

- `npm run check`: 0 errors / 0 warnings
- Worker / Durable Object tests: 12 passed
- E2E: 62 checks passed
- `npm audit`: 0 vulnerabilities
- Bundle: 513,081 B / 520,000 B (JS + Wasm + Service Worker)

## Deploying to Cloudflare

```bash
npm install
npx wrangler login
npx wrangler kv namespace create SHORTLINKS
# copy the returned id into wrangler.jsonc: kv_namespaces[0].id
npm run deploy
```

`wrangler.jsonc` ships with a placeholder KV namespace ID (`00000000000000000000000000000000`). Create `SHORTLINKS` in your own Cloudflare account and replace the placeholder before deploying. The shortener stays disabled by default (`shortener.config.js`).

For production note that the app's default URL is embedded in the browser extensions and the Android client. If you deploy to a different domain, update those constants (or configure a custom domain and update the extension/README references).

## Security and privacy

- Sync payloads are encrypted on-device (AES-GCM). The server stores ciphertext chunks, sequence numbers, group IDs, bearer hashes, invite verifiers and expiry metadata; it cannot decrypt bookmark/reading content.
- Sync keys, backup passwords and privacy passwords stay on the device.
- Release signing keys and Cloudflare tokens are not included in this repository. Android signing keys/properties live outside the repository.
- No external fonts, CDNs, analytics, ads or trackers are used.
- See [`SECURITY.md`](SECURITY.md) and the security/privacy sections of the Japanese README for the threat model and limitations.

## Android client verification (AppVerifier)

- Package: `dev.neonmark.client`
- Signing certificate SHA-256: `29:CF:75:4D:75:B7:86:6C:FD:78:0D:11:5C:2E:08:A3:78:76:C6:E4:4E:DA:C7:91:1D:FF:82:26:B9:3D:7D:C8`
- APK SHA-256: `ca06c3e218f79d2665cb9c6c52ee08c0b14adf9c8f456f3037a029c1cf68689c`
- Verification text: `public/downloads/babel-nest-client-verification.txt`

## Browser extensions

### Chrome / Edge

1. Open `chrome://extensions` (or `edge://extensions`)
2. Enable developer mode
3. Choose **Load unpacked** and select `extension/`

### Firefox 140+

1. Open `about:debugging#/runtime/this-firefox`
2. Choose **Load Temporary Add-on**
3. Select `extension-firefox/manifest.json`

The Firefox build shares the same popup UI, language switcher and save flow as the Chromium extension. It declares `browser_specific_settings.gecko.data_collection_permissions.required = ["none"]` and calls `permissions.request()` directly from the user gesture. Permanent installation in release Firefox requires signing through addons.mozilla.org (AMO); use the temporary add-on flow for local testing.

Both extensions support **Japanese / English** via **Connection settings** at the bottom of the popup; the choice is stored in extension storage.

Both extensions only request `activeTab`, `storage`, `scripting`, the default BABEL NEST host, and optional host permissions for custom deployments.

## Repository layout

- `src/` — Svelte PWA, store, sync client, IndexedDB/Yjs integration, UI components
- `core/` — Rust/Wasm core
- `worker/` — Cloudflare Worker + Durable Object sync backend and optional shortener
- `extension/` — Chrome / Edge Manifest V3 extension
- `extension-firefox/` — Firefox Manifest V3 extension
- `extension-client/` — Android share/external-link client
- `themes/` — archived experimental theme assets (not included in the build)
- `public/downloads/` — public APK / extension ZIP downloads and checksums
- `releases/` — versioned release artifacts
- `tests/` — Worker and Playwright E2E tests

## Credits and license

Created and implemented by **opencode go — `deepseek v4.1.flash 1214`**.

MIT License — see [`LICENSE`](LICENSE).
