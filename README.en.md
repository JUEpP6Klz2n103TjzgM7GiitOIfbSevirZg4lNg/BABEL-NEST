# BABEL NEST

[日本語](README.md) | **English**

**A quiet place to keep the pages you want to come back to.**  
BABEL NEST brings bookmarks and a "read later" list together in one light, calm app.

![BABEL NEST](docs/screenshots/desktop-light.png)

BABEL NEST keeps the tabs you mean to read out of your browser and in one tidy list. Use the same list on your phone and your computer, and open it even when you are offline. Everything synced is encrypted on your device before it is sent, so the server cannot read what you saved.

**[Open BABEL NEST](https://neonmark.0146828345034550217931361949287.workers.dev)**  
It works right in your browser. Add it to your home screen or desktop to launch it like an app.

## What makes BABEL NEST nice to use

### Put a page aside without thinking twice

- Paste a URL and press **Save**. Add a title or tags later if you want
- Bookmarks and reading items share the same screen and the same simple actions
- Organize with tags, search, sort, and switch between a list and a grid
- Mark something as **Done** when you finish it, so what is left to read stays clear

### The same list on every device

- Add something on one device and it reaches the others automatically
- Add a new device with a one-time invite link (or QR code) and a 6-digit code
- Changes made offline are kept on the device and sync when the connection is back
- Install it on your home screen or desktop and use it like a regular app

<img src="docs/screenshots/mobile-dark.png" alt="Mobile view in dark theme" width="330" />

### Keep private pages out of sight

- Hidden pages do not appear in your normal list, search or counts
- Lock hidden pages behind a password or passkey
- Optionally let a page delete itself after an hour, a day, a week and so on

### Nothing gets lost, and you can always move

- Export everything to a file you keep for yourself
- Choose a password to encrypt that file when exporting
- Import your existing browser bookmarks, or export BABEL NEST as bookmark HTML

### Save from wherever you already are

- Use the Chrome / Edge / Firefox extension to save the page you are looking at
- On Android, just pick BABEL NEST from the share menu
- Share a page's URL, show its QR code, or save the QR code as an image

### Make it look the way you like

- Light, dark, pure black, or follow your device setting
- Accent colors from presets or a color picker
- Switch the interface between Japanese and English

![Settings](docs/screenshots/settings.png)

## Getting started

1. [Open BABEL NEST](https://neonmark.0146828345034550217931361949287.workers.dev)
2. Paste a URL and press **Save**. Open the details section to add a title or tags
3. Use the **Reading** tab for things you want to read later, and press **Done** when finished
4. To add another device, open the sync panel and create an invite link or QR code
5. If you like it, add it to your home screen or desktop from your browser menu

## Privacy and safety

- Synced content is encrypted on your device before it is sent; the server cannot read it
- Sync keys and passwords stay on your device
- No analytics, ads, external fonts or trackers
- Hiding a page or locking it with a password is a feature of the app; it does not encrypt the device itself

See [SECURITY.md](SECURITY.md) and [docs/TECHNICAL.md](docs/TECHNICAL.md) (Japanese) for details and limitations.

## Downloads

- **Chrome / Edge extension**: [`releases/babel-nest-extension-1.7.0.zip`](releases/babel-nest-extension-1.7.0.zip)
- **Firefox 140+ extension**: [`releases/babel-nest-extension-firefox-1.7.0.zip`](releases/babel-nest-extension-firefox-1.7.0.zip)
- **Android client**: [`releases/babel-nest-client-2.5.0.apk`](releases/babel-nest-client-2.5.0.apk)
- You can also download them from the app's settings screen
- There is no iOS extension client; use BABEL NEST as a PWA from the home screen instead

### Installing the extensions

**Chrome / Edge**

1. Open `chrome://extensions` (or `edge://extensions`)
2. Turn on Developer mode
3. Choose **Load unpacked** and select the `extension/` folder

**Firefox 140+**

1. Open `about:debugging#/runtime/this-firefox`
2. Choose **Load Temporary Add-on** and select `extension-firefox/manifest.json`

Both extensions let you switch between Japanese and English under **Connection settings** at the bottom of the popup.

## For developers

```bash
npm install
npm run build:web
npm run cf:dev       # Cloudflare Workers-compatible local dev (http://127.0.0.1:8788)
npm run start        # standalone Node server (Node 22, SQLite)
npm run test:core
npm run test:worker
npm run test:server
npm run test:extensions
npm run test:e2e      # 64 checks incl. bundle budget
npm run release:check
```

See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) (Japanese) for running without Cloudflare, including Docker and the standalone Node server.

- [docs/TECHNICAL.md](docs/TECHNICAL.md) — technical details (former long-form README, Japanese)
- [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) — self-hosting (Cloudflare / Docker / Node)
- [docs/API.md](docs/API.md) — sync API, shortener and deep links
- [docs/EXTENSIONS.md](docs/EXTENSIONS.md) — extension permissions and data handling
- [SECURITY.md](SECURITY.md) — security and vulnerability reporting
- [CHANGELOG.md](CHANGELOG.md) / [RELEASE_NOTES.md](RELEASE_NOTES.md) — changelog and release notes
- [themes/README.md](themes/README.md) — archived theme design assets
- [extension/README.md](extension/README.md) / [extension-firefox/README.md](extension-firefox/README.md) — extensions

## Credits and license

This project (source code, UI, tests, documentation and archived theme assets) was created and implemented by **opencode go**, model **`deepseek v4.1.flash 1214`**.

MIT License. See [LICENSE](LICENSE) and [NOTICE](NOTICE).
