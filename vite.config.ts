import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Optional HTTPS for LAN testing on phones (camera, Service Worker and Web
 * Crypto require a secure context). Set VITE_HTTPS_CERT / VITE_HTTPS_KEY to a
 * locally trusted certificate (e.g. generated with mkcert) to enable it.
 */
function lanHttps() {
  const certPath = process.env.VITE_HTTPS_CERT;
  const keyPath = process.env.VITE_HTTPS_KEY;
  if (!certPath || !keyPath) return undefined;
  return { cert: readFileSync(certPath), key: readFileSync(keyPath) };
}

const https = lanHttps();

export default defineConfig({
  plugins: [
    svelte(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'autoUpdate',
      injectRegister: null,
      includeAssets: [
        'favicon.svg',
        'favicon-32.png',
        'apple-touch-icon.png',
        'icons/icon-192.png',
        'icons/icon-512.png',
        'icons/maskable-192.png',
        'icons/maskable-512.png',
      ],
      manifest: {
        id: '/',
        name: 'BABEL NEST — Bookmark & Reading Terminal',
        short_name: 'BABEL NEST',
        description:
          'ローカルファーストのブックマーク＆リーディングリスト。Rust/Wasmコア、IndexedDB、Yjs CRDT、E2EEリアルタイム同期とオフライン再現。',
        lang: 'ja',
        dir: 'ltr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'any',
        background_color: '#000000',
        theme_color: '#000000',
        categories: ['productivity', 'utilities'],
        share_target: {
          action: '/share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { title: 'title', text: 'text', url: 'url' },
        },
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{json,js,css,html,svg,png,ico,woff2,wasm}'],
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    https,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    https,
  },
});
