# BABEL NEST テーマ保管庫（アーカイブ）

実験的に実装した「スペシャルテーマ」5種を、デザイン資産として保管しています。
現在のアプリ本体（`src/` / `public/`）からは切り離されており、ビルド・Service Worker・配布物には含まれません。

## 収録テーマ

| フォルダ | テーマ名 | コンセプト | 専用アクセント | 背景の系統 |
| --- | --- | --- | --- | --- |
| `showaretro/` | 昭和レトロ | 純喫茶・琥珀 | `#a43a26` | 明るい生成り（`#f3e7d3`） |
| `heiseiretro/` | 平成レトロ | 着メロ・ポケベル | `#c0267d` | 明るいラベンダー（`#eee8ff`） |
| `y2k/` | Y2Kミレニアム | シルバー・ネオン | `#38e8ff` | 暗いミッドナイト（`#070a1c`） |
| `chromecore/` | Chromecore | 4色プリズム | `#1a73e8` | 明るいグレー（`#f1f3f4`） |
| `cartridge/` | 8BITワンダー | カートリッジ・ゲーム | `#c62f26` | 明るいクリーム（`#f5ecd8`） |

各フォルダの内容:

- `theme.css` — `:root[data-theme='<id>']` でスコープされたテーマCSS（CSS変数＋専用オーバーライド）
- `theme.json` — テーマ名・コンセプト・専用アクセント・`theme-color`・明暗・プレビュー用パレット
- `preview.png` — デスクトップ表示のプレビュー画像
- `preview-mobile.png` — スマホ表示のプレビュー画像

## 復元する場合の手順

1. `theme.css` の内容を `src/app.css` のテーマ定義群（`*, *::before, *::after` の直前）へ追加
2. `src/lib/store.svelte.ts` の `ThemeMode` / `ResolvedTheme` にIDを追加し、`loadLocalSettings()` の許可リストへ加える
3. `theme.json` の `accent` / `themeColor` / `light` を、スペシャルテーマ用のアクセント・`theme-color` 解決へ反映
4. `src/components/SettingsOverlay.svelte` にテーマ選択カード（`theme.json` の `preview` を利用）を追加
5. `npm run check` / `npm run test:e2e` で回帰確認

## 設計メモ

- ブラー（`backdrop-filter`）は不使用。静的なグラデーション・ドット/方眼パターン・ハードシャドウのみで軽量に構成
- スペシャルテーマ中は専用アクセントを使用し、通常テーマへ戻ると保存済みのユーザーアクセントへ復帰する想定
- 専用フォントはシステムフォントのみ（昭和レトロは明朝系フォールバック）
- 現行アプリのテーマは `default` / `dark` / `light` / `black` の4種のみ
