# Changelog

このプロジェクトの主な変更点を記録します。形式は [Keep a Changelog](https://keepachangelog.com/ja/1.1.0/) に近い箇条書きで、バージョンは公開リリース単位です。

## [Unreleased]

### Added

- 日本語 / English のUI切り替え（PWA設定画面、Chrome / Edge / Firefox拡張のポップアップ）。翻訳辞書は Service Worker で precache
- 自己ホスト用の standalone Node サーバー（`server/`、`node:sqlite`、追加の実行時依存なし）と `Dockerfile` / `docker-compose.yml`
- 自己ホスト・API・拡張権限のドキュメント（`docs/SELF_HOSTING.md`、`docs/API.md`、`docs/EXTENSIONS.md`）
- GitHub Actions CI（型チェック、ビルド、Workerテスト、standaloneサーバーテスト、E2E、`npm audit`、Rustテスト）と Dependabot
- iOS向けのクリップボード貼り付けボタンとホーム画面追加ガイド
- Service Worker の activate 時に古い precache アセットを削除
- 短縮URLの削除トークン（`X-Delete-Token`）と同一オリジン検査の厳格化
- 公開ページ（README / README.en）の読みやすさ改善とスクリーンショット

### Changed

- パスワード／バックアップの KDF 反復回数を 600,000 回へ引き上げ、最小文字数を 8 文字に変更（旧パスワード・旧バックアップは後方互換）
- 暗号化バックアップ v2 で封筒ヘッダーを AES-GCM の AAD に追加（v1 バックアップも復号可能）
- マテリアルユー（端末カラー）対応を廃止し、アクセントカラーはプリセットとカラーピッカーに整理
- `SECURITY.md` に非公開脆弱性報告の窓口と対象範囲を明記

## [1.0.0] - 2026-12-26

### Added

- ローカルファーストのブックマーク＆リーディングリスト PWA（Svelte + Rust/Wasm コア + IndexedDB + Yjs）
- Cloudflare Durable Objects 経由の E2EE 同期、ワンタイム招待＋OTP、オフラインアウトボックス
- 平文 / 暗号化 JSON バックアップ、Netscape ブックマーク HTML の入出力
- 非表示アイテム、パスワード / パスキーロック、自動消去
- 共有 URL・QR コード・QR 画像保存（独自ドメイン限定の短縮URLは既定無効）
- Chrome / Edge / Firefox 拡張、Android 共有クライアント（v2.5.0）
- テーマ（デフォルト / ダーク / ライト / 完全な黒）、アクセントカラー、カラーピッカー
- 廃止したスペシャルテーマ5種を `themes/` にアーカイブ
- プライバシーポリシー、セキュリティヘッダー、`SECURITY.md`、技術ドキュメント（`docs/TECHNICAL.md`）
