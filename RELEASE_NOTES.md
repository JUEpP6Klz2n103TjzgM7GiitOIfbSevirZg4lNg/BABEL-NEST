# BABEL NEST v1.0.0

ローカルファーストのブックマーク＆リーディングリストPWA、**BABEL NEST v1.0.0** の公開リリースです。

## 主な特徴

- **ローカルファースト**: Rust/Wasmコア、IndexedDB、Yjs CRDTで端末内にデータを保存
- **E2EEリアルタイム同期**: Cloudflare Durable Objects経由。サーバーは内容を復号できない
- **ワンタイム招待＋OTP**: 使い捨ての招待リンクと6桁の番号で安全に端末追加
- **オフライン対応**: オフライン中の編集はIndexedDBにキューし、復帰時に自動同期
- **バックアップ / 移行**: 平文・暗号化JSONバックアップ、Netscape形式HTMLの入出力
- **非表示・自動消去**: パスワード／パスキーでプライベートビューをロック、期限付きアイテムに対応
- **共有機能**: 元URL共有、QRコード表示、QRのPNG画像保存（短縮URLは独自ドメイン向け上級オプション）
- **PC拡張 / Androidクライアント**: Chrome / Edge / Firefox向けブラウザ拡張とAndroid共有クライアントから `#save?` で自動保存
- **PWA**: インストール可能、オフライン起動、Android共有ターゲット対応
- **テーマ**: デフォルト／ダーク／ライト／完全な黒、専用カラーピッカー対応
- **言語**: 日本語 / English を設定画面から切り替え（PWA・Chrome / Edge / Firefox拡張）
- **デザイン資産**: 廃止したスペシャルテーマ5種を `themes/` にアーカイブ
- **ドキュメント**: 日本語README / 英語README（`README.en.md`）を同梱

## 公開URL

- **PWA**: https://neonmark.0146828345034550217931361949287.workers.dev

## 配布物

- **Android拡張クライアント v2.5.0**: `releases/babel-nest-client-2.5.0.apk`
  - Package: `dev.neonmark.client`
  - 署名証明書 SHA-256: `29:CF:75:4D:75:B7:86:6C:FD:78:0D:11:5C:2E:08:A3:78:76:C6:E4:4E:DA:C7:91:1D:FF:82:26:B9:3D:7D:C8`
  - APK SHA-256: `ca06c3e218f79d2665cb9c6c52ee08c0b14adf9c8f456f3037a029c1cf68689c`
- **BABEL NEST Extension v1.7.0（Chrome / Edge）**: `releases/babel-nest-extension-1.7.0.zip`
  - SHA-256: `3bdc968b6c23e8fa589b06fdcc6b50faadac661cd474d72f84bbe26704cba2a5`
- **BABEL NEST Extension v1.7.0（Firefox 140+）**: `releases/babel-nest-extension-firefox-1.7.0.zip`
  - SHA-256: `5cca522d214b13581cfbe5f1dd9094f238ca8e7ed4ada642bd8175d678ed0151`

## セキュリティ

- 同期データは端末内でE2EE（AES-GCM）されてから保存されます
- 同期キー・バックアップのパスワード・リリース署名鍵はリポジトリに含まれません
- 外部フォント・CDN・広告・トラッカーは使用していません
- 詳細は [`SECURITY.md`](SECURITY.md) および [`docs/TECHNICAL.md`](docs/TECHNICAL.md) を参照してください

## 検証

- `npm run check`: 0 errors / 0 warnings
- Worker / Durable Objectテスト: 12 passed
- E2E: 64 checks passed
- `npm audit`: 0 vulnerabilities
- バンドル: 513,288 B / 520,000 B（JS + Wasm + Service Worker）

## クレジット

本プロジェクトは **opencode go** のモデル **`deepseek v4.1.flash 1214`** によって作成・実装されました。

## ライセンス

MIT License（[`LICENSE`](LICENSE) を参照）
