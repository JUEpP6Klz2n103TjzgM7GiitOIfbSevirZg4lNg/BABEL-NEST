# BABEL NEST（技術ドキュメント）

> このファイルは、公開トップページを読みやすく整理する前の詳細ドキュメントです。設計・検証・既知の制約などの記録として残しています。

[日本語](README.md) | [English](README.en.md)

ローカルファーストのブックマーク＆リーディングリスト PWA。
**Rust → Wasm** の業務コア、**IndexedDB** 永続化、**Yjs CRDT** を土台に、**Cloudflare Durable Object を使った E2E 暗号化リアルタイム同期＋オフライン更新ログ**、**ワンタイム招待＋OTP ペアリング**、**バックアップ / ブラウザ移行**、**URL共有（短縮URLは独自ドメイン向け上級オプション）**、**PC拡張 / Android共有ターゲットからの追加**、**非表示アイテム**、**テーマ / アクセントカラー**をまとめています。

> **作成・実装について**  
> 本プロジェクト（ソースコード、UI、テスト、ドキュメント、テーマ保管庫）は、**opencode go** のモデル **`deepseek v4.1.flash 1214`** によって作成・実装されました。

## 概要

**BABEL NEST** は、Rust/Wasmコアと IndexedDB、Yjs CRDT で動くローカルファーストのブックマーク＆リーディングリスト PWA です。Cloudflare Durable Object を使った E2EE 同期、ワンタイム招待＋OTP、オフライン編集、暗号化バックアップ、非表示・期限付きアイテム、QR共有、PC拡張およびAndroid共有クライアントを備えています。

### 主な特徴

- **ローカルファースト**: ブックマークとリーディングリストを端末内の IndexedDB に保存。オフラインでも起動・編集可能
- **E2EEリアルタイム同期**: 同期内容は端末内で AES-GCM 暗号化し、Cloudflare Durable Object 経由で端末間同期
- **ワンタイム招待＋OTP**: 使い捨ての招待リンクと6桁の番号で新しい端末を追加
- **オフライン更新キュー**: オフライン中の変更は IndexedDB に保存し、オンライン復帰・再起動時に自動送信
- **バックアップ / 移行**: 平文・暗号化JSONバックアップ、Netscape形式HTMLのインポート／エクスポート
- **非表示・自動消去**: パスワード／パスキーによるプライベートビューのロック、期限付きアイテムの自動消去
- **共有機能**: 元URLの共有、QRコード表示、QRのPNG画像保存（短縮URLは独自ドメイン向け上級オプション）
- **PC拡張 / Androidクライアント**: Chrome / Edge / Firefox向けブラウザ拡張ポップアップおよびAndroid共有クライアントから `#save?` で自動保存
- **PWA**: インストール可能、Service Workerによるオフライン起動、Android共有ターゲット対応
- **テーマ / アクセントカラー**: デフォルト／ダーク／ライト／完全な黒、専用カラーピッカー対応
- **言語**: 日本語 / English を設定画面から切り替え（拡張機能ポップアップにも言語切替を搭載）

### 公開URL・配布物

- **PWA**: https://neonmark.0146828345034550217931361949287.workers.dev
- **Android拡張クライアント**: `releases/babel-nest-client-2.5.0.apk`（PWA設定画面からもダウンロード可能）
- **ブラウザ拡張（Chrome / Edge）**: `releases/babel-nest-extension-1.7.0.zip`
- **ブラウザ拡張（Firefox 140+）**: `releases/babel-nest-extension-firefox-1.7.0.zip`
- **テーマ保管庫**: [`themes/README.md`](themes/README.md)（廃止したスペシャルテーマのデザイン資産）
- **リリースノート**: [`RELEASE_NOTES.md`](RELEASE_NOTES.md)

```
BABEL NEST v1.0.0 // CLOUDFLARE WORKER + STATIC ASSETS + DURABLE OBJECT + KV
E2EE AES-GCM / ONE-TIME INVITE + OTP / REAL-TIME LONG-POLL / OFFLINE REPLAY
PRIVATE VAULT / BACKUP / BROWSER MIGRATION / SHORT LINKS / THEMES
```

- 表示名: **BABEL NEST**（旧 NEONMARK）。保存キー `neonmark.*`・同期プロトコル定数 `NEONMARK-*`・パッケージ ID などの内部識別子はデータ互換のため変更しません。
- 同期方式: 同期キーを共有した端末同士が、Cloudflare 上の暗号化更新ログを介してリアルタイム同期。新規端末は**使い捨ての招待リンク＋6 桁 OTP**で参加
- 起動（ローカル Worker）: `npm run build:web && npm run cf:dev` → `http://localhost:8788`
- デプロイ: `npm run deploy`（`build:web` → `wrangler deploy`）
- 検証: `npm run test:core`（Rust 14）／ `npm run test:worker`（Worker / Durable Object / 短縮URL 12）／ `npm run test:e2e`（Playwright 64）

> **TURN / STUN / WebRTC は同期経路に使用していません。** 同期は Cloudflare Durable Object を介した E2EE のロングポーリングで行います。

---

## 主な挙動

| 項目 | 動作 |
| --- | --- |
| アプリを開く | 同期設定済みなら、起動直後に自動で接続を開始し、ヘッダーに `ONLINE` を表示 |
| 両端末が開いている | ローカル変更を暗号化してサーバーへ push、待機中の他端末へ即時配信（リアルタイム同期） |
| **片方の端末しか開いていない** | 変更は暗号化されて Durable Object に保存。もう一方の端末を後から開くと、カーソル以降を復号・適用して再現 |
| オフラインで編集 | IndexedDB の送信キュー（アウトボックス）に保存。アプリを閉じても残り、オンライン復帰・再起動時に自動送信 |
| リロード | 同じ端末は自動再接続。OTP・承認画面は不要 |
| 新規端末の追加 | 既存端末が**使い捨て招待リンク＋6 桁 OTP**を発行。リンクは期限切れ・使用済みで自動的に新しいものへ更新 |
| 明示的な解除 | 同期パネルの解除ボタンを**3 秒以内に 2 回押す**（誤操作防止）と停止。1 回目はアームのみ |
| 再参加 | 解除した端末は、既存端末が新しく発行した招待リンク＋OTP で再参加。サーバーログとローカルデータを Yjs でマージ |
| 非表示・自動消去 | 非表示ブックマーク / リーディングは通常一覧・統計・タグ候補から除外。任意でパスワード / パスキーロック、任意の時間制限で自動消去（通常表示でも利用可） |
| バックアップ | 平文 JSON / 暗号化 JSON（PBKDF2-SHA256 + AES-GCM、パスワードは自動生成 20 文字 or 任意設定） |
| ブラウザ移行 | ブラウザの Netscape ブックマーク HTML を取り込み／BABEL NEST から同形式を書き出し |
| 外観 | デフォルト（端末設定に追従）/ ダーク / ライト / 完全な黒、アクセントカラーはプリセット＋専用カラーピッカー |
| 言語 | 日本語 / English。PWA設定画面およびブラウザ拡張の接続先設定から切り替え、端末に保存 |
| 共有 | 各ブックマーク・リーディングの共有アイコンから、通常は元のURLをそのまま共有（Web Share API またはクリップボード）。独自ドメインで上級オプションを有効にした場合のみ、`/{instance_id}/s/{code}` の短縮URLを発行 |
| PCから追加 | Chrome / Edge / Firefox の拡張機能ポップアップから、現在のページをブックマーク／リーディングへ追加。`#add?` ディープリンクでアプリの追加フォームへ引き渡す |
| スマホから追加（Android） | インストール済みPWAを共有先に登録（Web Share Target）。共有メニューから開くと追加フォームへ URL・タイトルが入る。POSTはService Workerが端末内で処理 |
| リンクの開き方 | Android ではリンクの `href` 自体を `intent://` にし、統合Androidクライアント **BABEL NEST拡張クライアント** 経由で Android の既定ブラウザへ渡す。設定は「デフォルトのブラウザ（既定）/ アプリ内」の2択のみ。デスクトップ・iOS は新規タブ |

同期キー（32 バイト、base64url 43 文字）は同期コードとして実質パスワード同等ですが、**招待リンクや QR には含まれません**。同期キーは端末の localStorage にのみ保存されます。

---

## UI / 操作（Chromium / Firefox に馴染むミニマル刷新）

- **デザイン方針**: ネオン・グリッド背景・大型マストヘッド・端末風の装飾を廃止し、Chromium / Firefox のブックマーク管理に近い、静かで実用的な見た目に刷新。
  - 既定アクセントをネオングリーンから落ち着いたブルー `#8ab4f8` に変更（旧既定 `#00ff88` は初回読み込みで一度だけ移行。任意アクセントは設定から変更可能）。
  - フォントはシステムUIフォント（Segoe UI / Roboto / Noto Sans JP 等）。同梱の JetBrains Mono は廃止。
  - 背景はフラット。角丸・控えめな罫線・小さなメニューで構成。主要UIから `[ ... ]` や `//` の端末風ラベルを除去。
  - デフォルト（端末の `prefers-color-scheme` に追従）/ ダーク / ライト / 完全な黒、専用カラーピッカーに対応。ロゴ・PWAアイコン・拡張アイコンを刷新。描画負荷を抑えるため `backdrop-filter` などのブラー処理は使用しません。
  - 実験的に実装したスペシャルテーマ5種（昭和レトロ / 平成レトロ / Y2Kミレニアム / Chromecore / 8BITワンダー）は本体からは廃止し、デザイン資産として [`themes/`](themes/README.md) にテーマ別フォルダで保管しています（ビルド・Service Worker・配布物には含まれません）。
- **スリムな固定トップバー**: ロゴ、同期状態ピル、設定アイコンのみ。サイドバーと大型ヘッダーは廃止。背景は不透明にして、スクロール時に背後の操作ボタンが透けないようにした。
- **ブックマークのクイック追加を最小化**: 既定では `URL` 入力欄と `保存` ボタンだけを表示。タイトル・タグ・非表示・自動消去は「タイトル・タグ・オプション」を展開したときだけ表示し、URLを入れてすぐ保存できる。保存後は自動的に折りたたむ。
- **表示形式（リスト / グリッド）**: 既定はリスト。ブックマーク・リーディング双方にリスト/グリッド切替アイコンを追加し、選択を端末に保存。グリッドはPCで複数列、スマホで2列のコンパクトなカード表示（タイトルは2行クランプ）。
  - グリッド表示中に編集する場合は、カード内に押し込まず **グリッド全幅の編集パネル** に展開。PCは3列、スマホは2列の入力レイアウトで、狭いカード内での窮屈さを解消。フラグ領域の高さを揃え、表示・非表示や期限バッジでカード高さがずれないようにした。
- **一覧**: ブラウザのブックマーク一覧のようにフラットな罫線リスト。タイトルを大きめ（17px / モバイル16px）にし、**URLは既定で非表示**（編集フォームで開示）。デスクトップの操作ボタンは固定幅の4列グリッド／グリッド表示では2×2で幅を統一し、表示・非表示や完了・未読の切替でも共有ボタン位置やタイルがずれない。
- **タブ / 一覧の統一**: ブックマークとリーディングのタブはセグメント型ピルで選択状態を明示（モバイルは等幅2分割）。ツールバー・一覧行・グリッドカードのレイアウトをブックマーク／リーディングで完全統一し、リーディングの左チェックボックスは廃止（完了／未読に戻すボタンに統一、読了はフラグ表示）。タグフィルターには **「タグなし」** チップを常設。
- **ヘッダー再読み込み**: ヘッダーに再読み込みボタンを追加（ブラウザUIを開かずアプリをリロード）。
- **共有QR / 画像保存**: 共有アイコンで共有ダイアログを開き、URLのQRコードを表示。共有・コピー・**QRのPNG画像保存**が可能。QR生成は端末内で完結し、オフラインでも動作。
- **共有 / 上級オプションの短縮URL**: ブックマーク・リーディング双方のタイトル行右端に共有アイコンを配置。通常は元のURLをそのまま共有シートへ渡し、非対応環境ではクリップボードへコピーします。短縮URLは既定で無効で、**独自ドメインをWorkerへ割り当てた所有者だけ**が `shortener.config.js` で有効化できます（workers.dev では共有API自体が404）。有効時のリンクは `DELETE /{instance_id}/s/{code}` で失効可能です。
- **PC拡張 / Android共有ターゲット**: 追加フォームは `#add?` を受けて URL・タイトル・タグを事前入力。PCはブラウザ拡張のポップアップ、Androidは共有メニューからBABEL NESTを選ぶだけで追加画面を開けます。
- **タグ候補**: 1行の横スクロール表示に変更し、タグが多い環境でも編集・追加フォームの高さを圧迫しない。
- **タグの統合と非表示**: 通常アイテムと非表示アイテムのタグを統合し、タグ候補・絞り込みの件数は両方を合算。設定「タグの非表示」で任意のタグを非表示にでき、通常の候補・絞り込み・行表示・検索・統計から除外（非表示ビューと設定では表示）。非表示タグはYjsで同期。
- **タブ / 統計**: タブ下のバー・下線を廃止し、文字の太さと色で選択状態を表示。統計は `ブックマーク / 未読 / 読了 / タグ` の1行表示。
- **リーディングリストをブックマークと統一**: クイック追加（URL＋保存、タイトル/タグ等は折りたたみ）、検索、並び替え、非表示切替、リスト/グリッド切替、タグ絞り込み、同じ行アクション配置をブックマーク側と共通化。読了状態フィルター（すべて/未読/読了）は補助行として維持。
- **初期化（3回クリック・上級操作）**: 設定画面の最下部に折りたたみ式の「初期化」を配置。展開して「初期化」ボタンを押すと、表示が **重大な操作 → 本当に初期化しますか？ → 後悔しませんね？** と2回変化し、3回目のクリックで実行されます（2.5秒無操作でリセット、折りたたむと解除）。危険な操作はライト／ダーク共通で読める黒地＋流れる黄のハザードストライプ、展開時のスライドイン、1回目は赤い警告パルス、2回目（後悔しませんね？）はさらに暗い黒赤・深紅へ沈み込むような配色と深紅のパルスへ変化。ボタンはクリックごとに揺れる警告アニメーション付き。実行すると local/session の `neonmark.*` 設定・IndexedDB・期限タイマーを消去し、認証付き `DELETE /api/sync/:groupId` でサーバー上の暗号化同期ログも削除して初期状態で再起動します（オフライン等で削除通信に失敗してもローカル初期化は継続）。
- **検索・ソート**: 検索は丸みのある検索バー。デスクトップではソート・非表示切替と1行、モバイルでは検索1行＋ソート/非表示の1行。
- **キーボード**: `/` または `Ctrl/Cmd+K` で検索、`N` でクイック追加URL欄へフォーカス。
- **PC / スマホ最適化**:
  - デスクトップ: 最大1120px、行操作を右側に配置。
  - スマホ: ヘッダー46px、URL欄と追加ボタンを同じ行、タイトル/タグを2列、タグ候補は横スクロール、行操作は折り返し、セーフエリア対応。
- **PWA起動モード**: 互換性と安定起動を優先し `display_override: ["standalone", "minimal-ui"]`。モバイルPWAの起動不能を避けるためフルスクリーン固定は行いません。Android WebAPKのジェスチャーバー裏は manifest の `background_color` を参照するため、`theme_color` とあわせて `#000000` に統一しています。
- **設定のダウンロード**: Androidでは「Android拡張クライアント」のAPKと検証情報、PCでは「BABEL NEST Extension」のChrome / Edge用・Firefox用ZIPを設定画面からダウンロード可能。
- **設定UIの刷新**: 設定をカード型セクション、丸みのあるセグメント切替、アクセントリング付きカラースウォッチに刷新。スマホではフルスクリーンシート表示にして余白・タップ領域を改善。
- **通知**: シンプルなドット＋メッセージのトースト。ライトテーマでも視認性を維持。
- **モバイル再読み込み**: `history.scrollRestoration = "manual"` と起動完了後の `scrollTo(0, 0)` により、リロード時に保存スクロール位置で固定ヘッダー下へ統計・タブが潜り込む問題を解消。
- **同期の耐久性修正**: 受信更新のカーソルは、対応する Yjs スナップショットを IndexedDB に保存できた後でのみ確定するよう変更。localStorage のカーソルは IndexedDB の確定カーソル以下にクランプし、旧バージョンや破損状態（確定カーソルなし／カーソルだけ先行）では一度サーバーログを先頭から再取得して欠落を修復します。サーバー seq がカーソルより小さい場合も 0 から再取得します。

## アーキテクチャ

```
┌──────────────────────── Cloudflare Worker（単一デプロイ） ─────────────────────────┐
│  Workers Static Assets: dist/（PWA・Wasm・manifest・カスタム SW）                       │
│  _headers: CSP / Permissions-Policy / Referrer-Policy / COOP / HSTS                   │
│                                                                                       │
│  Worker entry (worker/index.js)                                                       │
│   ├─ /api/sync/:groupId/{push|pull|invite|enroll} → Durable Object SyncRoom            │
│   └─ /{instance_id}/s[/{code}] → Workers KV (独自ドメイン限定・上級オプションの短縮URL)     │
│        ・認証: SHA-256(Bearer token) === groupId（グループ API）                       │
│        ・招待: verifier + wrappedKey + TTL + 試行回数のみ保存（K / OTP / proof は不保存） │
│        ・ログ: seq + 暗号文チャンク（60,000 文字ずつ）+ マニフェストのみ                 │
│        ・pull: since 以降を返す。待機中は最大 20 秒 long-poll                           │
└───────────────────────────────────────────────────────────────────────────────────────┘
                 ▲ HTTPS（Bearer token / Authorization なしの enroll は proof のみ）
                 │ 本文は AES-GCM 暗号文（同期）／verifier・wrappedKey（招待登録）
┌────────────────┴──────────── ブラウザ A ─────────────┐   ┌──────────── ブラウザ B ─────────────┐
│ Svelte 5 UI → Rust/Wasm コア → Yjs Y.Doc + IndexedDB │   │ 同じアプリ                           │
│ ・ローカル Yjs 更新をアウトボックス → 暗号化 → push   │   │ ・招待リンク + 6 桁 OTP で参加       │
│ ・pull ループ（リアルタイム＋起動時リプレイ）          │   │ ・以降は自動同期（OTP 不要）         │
│ ・招待発行 / 有効期限切れで自動再発行                 │   │ ・既存データは初回 push で CRDT 合流  │
└──────────────────────────────────────────────────────┘   └───────────────────────────────────────┘
```

### 1. Rust / Wasm 業務コア（`core/`）

- `src/lib/wasm/pkg/` に `wasm-bindgen`（target: web）出力を同梱。リリースビルドは `wasm-pack` 後に `scripts/optimize-wasm.mjs` が npm 版 `wasm-opt -Oz` で最適化。
- モデル: `Bookmark`（URL / タイトル / タグ / 作成・更新時刻 / 更新者 / 削除フラグ）、`ReadingItem`（URL / タイトル / 追加・完了・更新時刻 / 更新者 / 削除フラグ）。
- **整合性**: エンティティごとの LWW レジスタを追記専用オペレーション集合上で解決。勝敗は `(ts, by, id)` の辞書順で決まり全レプリカで決定的。削除はトゥームストーンとして残す。`ts` は壁時計とコア内部クロックの最大値＋1（簡易 HLC）。
- **遠隔 Op の再検証**: URL 正規形、`updatedAt == ts` / `updatedBy == by`、タグ・タイトルの正規形、上限、未来時刻などを Rust 側で検証し、不正 Op は状態を変えず破棄。
- Rust テスト 14 件（CRUD、LWW 可換性、トゥームストーン、偽造 Op 拒否、復元、ストレス）。

### 2. 永続化（IndexedDB / localStorage / Yjs）

| 保存先 | キー | 内容 |
| --- | --- | --- |
| IndexedDB `neonmark-db` / store `kv` | `yjs-doc-v1` | Yjs スナップショット（Rust Op ログ + メタ情報） |
| 同上 | `sync-pending-v1` | 暗号化前の Yjs 更新アウトボックス |
| Yjs `Y.Map("ops")` | `op:<id>` | Rust コアが生成・検証した不変 Op |
| Yjs `Y.Map("meta")` | `<itemId>` | リーディングタグ、非表示フラグ、自動消去期限 |
| localStorage | `neonmark.sync.v1` | `{ key, cursor }`。同期キーと pull カーソル。解除するまで残る |
| localStorage | `neonmark.settings.v1` | テーマ、アクセントカラー、リンクの開き方 |
| localStorage | `neonmark.privacy.v1` | パスワードハッシュ（PBKDF2 salt/hash/iterations）とパスキー credentialId |
| localStorage | `neonmark.invite.ttl.v1` | 招待の有効期限（分、既定 10） |
| localStorage | `neonmark.device-id` | LWW タイブレーク用端末 ID |

- 起動時: IndexedDB → `Y.applyUpdate` → `opsMap` を Rust `load_ops` で再構築 → スナップショット描画。続けて `SyncManager.init()` がアウトボックスを復元し、自動で push / pull を開始。
- 1 秒ごとの期限チェックで、`expiresAt <= now` のブックマーク / リーディングを自動削除（通常表示・非表示の両方）。期限切れは起動直後にも処理。
- **同期カーソルの耐久性**: `sync-cursor-v1`（IndexedDB）に保存したカーソルを正とし、localStorage のカーソルは `min(local, committed)` にクランプ。受信バッチは Yjs ドキュメントを IndexedDB へ保存してからカーソルを確定。IndexedDB に確定カーソルがない旧状態では 0 からフル再取得し、欠落を自動修復。
- 変更時はマイクロタスクで保存し、`visibilitychange` / `pagehide` でもフラッシュ。失敗時は通知してメモリ内モードへ。

### 3. 同期キーと暗号

| 導出物 | 計算 |
| --- | --- |
| 同期キー | 32 バイトの `crypto.getRandomValues`。base64url 43 文字。端末の localStorage にのみ保存 |
| Bearer token | `base64url(SHA-256("NEONMARK-AUTH-v1\n" \|\| key))`（43 文字） |
| groupId | `base64url(SHA-256(token))`（43 文字） |
| 暗号鍵 | `SHA-256("NEONMARK-ENC-v1\n" \|\| key)` を WebCrypto AES-GCM 256-bit キーとして import |

- **groupId が token のハッシュそのもの**なので、Durable Object は `SHA-256(Authorization: Bearer token) === groupId` を照合するだけ。最初の書き込みで認証ハッシュを固定する方式ではなく、groupId を見た第三者が先にグループを占拠する余地がありません。
- 暗号文は更新ごとにランダム 12 バイト IV + AES-GCM 出力。`base64url(iv || ciphertext || tag)` として送信・保存（同期ログの AAD なし）。
- **同期キー自体はサーバーへ送りません。** サーバーが受け取るのは派生 token と暗号文だけです。token から暗号鍵は導出できません。

### 3-2. ワンタイム招待と OTP

- ホストが「新しい端末を追加」を押すたびに、新しい `inviteSecret`（32 バイト）・`inviteId`（12 バイト）・6 桁 OTP（CSPRNG から均等生成）を作成します。
- 招待リンクは `#invite=<groupId>.<inviteId>.<inviteSecret>`。**長期同期キーも OTP も含みません**。QR にはこのリンクだけを入れ、OTP はホスト画面に表示します。
- クライアントは `proof = SHA-256("NEONMARK-INVITE-PROOF-v1\n" + inviteSecret + "\n" + OTP)` を計算。`verifier = SHA-256(proof)` と、`inviteSecret + OTP` 由来の AES-GCM 鍵で同期キーをラップした `wrappedKey`（AAD に groupId）をサーバーへ登録します。
- 新端末は OTP を入力すると proof だけを送信。サーバーは `SHA-256(proof) === verifier` を確認し、成功時に一度だけ `wrappedKey` を返します。端末は手元で同期キーを復号します。
- サーバーが保存するのは `verifier`・`wrappedKey`・有効期限・失敗回数のみ。**同期キー・OTP・proof は保存しません。**
- 6 桁 OTP は招待ごとに **5 回失敗で無効化**。有効期限は最短 30 秒〜最長 24 時間（UI は 1〜1440 分）。有効な招待はグループごとに 1 件で、新しく発行すると以前の招待は置換されます。
- 招待リンクが漏れても OTP がなければ proof を作れず、OTP だけ知っていても inviteSecret がなければ proof を作れません。**QR と OTP を同じ画面に表示するため、画面を盗み見た人には両方渡ります**。より強い二要素にする場合は OTP を口頭・別チャネルで伝えてください。
- QR ペアリングでは読み取り後に自動参加せず、必ず「6 桁の番号を確認して参加」ステップへ進みます。
- 期限切れ・使用済み（新端末が消費）をホストがタイマー / 4 秒間隔のステータスポーリングで検知し、**自動で新しいリンクと OTP を発行**します（古いリンクは無効）。

### 4. Worker / Durable Object API

| API | 動作 |
| --- | --- |
| `POST /api/sync/:groupId/push` | `Authorization: Bearer <token>` と `{ "payload": "<base64url>" }`。payload は最大 1,500,000 文字。60,000 文字ずつ `u:<seq>:cNN` に、チャンク数を `u:<seq>:n` に保存し、最後に `seq` を進めて `{ seq }` を返す |
| `GET /api/sync/:groupId/pull?since=<cursor>&wait=1` | `since` より後の更新を `{ updates: [{ seq, payload }], seq }` で返す。1 回最大 100 更新 / 1,500,000 文字。未読が無く `wait=1` なら最大 20 秒待機し、push で即起こされる |
| `POST /api/sync/:groupId/invite` | グループ token で認証。`{ inviteId, verifier, wrappedKey, ttlSeconds }` を検証し、最新の招待 1 件だけを保存（以前の招待は置換）。TTL は 30〜86,400 秒 |
| `GET /api/sync/:groupId/invite?inviteId=…` | グループ token で認証。`{ active, reason, expiresAt, attemptsRemaining }` を返す。期限切れは削除 |
| `POST /api/sync/:groupId/enroll` | グループ token 不要。`{ inviteId, proof }` を検証し、正しければ `{ wrappedKey }` を返して招待を消費。誤りは 403＋残り回数、5 回失敗で 429 にして招待を削除。期限切れは 410 |

- グループ API の認証失敗・不正 token は 404（グループ不存在と区別不能）。token 欠落・短すぎは 401。`enroll` のみワンタイム proof で認証。
- `/api/*` は `Origin` がリクエスト URL と異なる場合、または `Sec-Fetch-Site` が `same-origin` / `none` 以外なら **403**。JSON のみ返し、`Cache-Control: no-store`、`X-Content-Type-Options: nosniff`。
- Durable Object 内で seq 更新・招待の発行/消費を直列化（`exclusive`）し、全チャンクとマニフェストを書き終えてから `seq` を進めます。招待の消費は成功時に即削除する一度きり。
- 同期ログの上限は **100,000 更新**。上限到達時は 507 を返し、クライアントは同期エラーを表示します。
- `wrangler.jsonc` は `SYNC` バインディング + `SyncRoom`（SQLite Durable Object）、`SHORTLINKS`（Workers KV）、`run_worker_first: true` を設定。旧 `SignalingRoom` は migration `v2` で削除します。

### 4-2. 上級オプション: 独自ドメイン限定の短縮URL共有 API

短縮URLは既定で**無効**です。通常の共有ボタンはブックマーク／リーディングの元URLをそのまま共有します。短縮URLは、Workerに独自ドメインを割り当てた所有者だけが有効化できる上級オプションとして提供します。

- `shortener.config.js` の既定値:
  ```js
  export const SHORTENER_CONFIG = {
    enabled: false,
    customDomain: '',
    instanceId: '',
  };
  ```
- 有効化手順（独自ドメイン所有者向け）:
  1. Cloudflare で独自ドメインを Worker の Custom Domain / Route として割り当てる（例: `short.example.com`）。アプリ本体も同じ独自ドメインで配信する構成を推奨。
  2. `shortener.config.js` を `enabled: true`, `customDomain: 'short.example.com'` に変更（必要なら `instanceId: 'babel'` も指定）。`instanceId` が空なら workers.dev サブドメイン部分、それ以外のホストでは `neonmark` にフォールバック。
  3. デプロイする。`isShortenerEnabled()` は `customDomain` とリクエストホストが完全一致し、かつ `*.workers.dev` でない場合のみ有効になります。
- **workers.dev では無効**: 既定設定では Worker が短縮URLパスを 404 にし、KVへの書き込みも行いません。独自ドメイン以外のホストへ誤って公開されることもありません。
- 短縮URLの形式: `/{instance_id}/s/{code}`。`code` は `crypto.getRandomValues` で生成する 11 文字（`a-z0-9` のうち紛らわしい `0/O/1/l/I` を除外した 31 文字、棄却サンプリングで偏りなし）。衝突時は再生成。
- ストレージ: Workers KV binding `SHORTLINKS`（上級オプション有効時のみ使用）、キーは `s:{instance_id}:{code}`、値は目的地 URL のみ。Destination をログへ出さない。

| API | 動作 |
| --- | --- |
| `POST /{instance_id}/s` | 独自ドメインで有効化済みのときだけ動作。同一オリジン限定。本文 `{ "url": "https://..." }` → KV に保存し `{ "short": "/{instance_id}/s/{code}", "deleteToken": "<48桁hex>" }` を 200 で返す |
| `GET /{instance_id}/s/{code}` | 有効化済みの独自ドメインでのみ、KV から目的地を取得し **302** でリダイレクト。存在しない・不正・無効時は 404 |
| `DELETE /{instance_id}/s/{code}` | 有効化済みのときだけ動作。同一オリジン限定。作成時に返した削除トークンを `X-Delete-Token` ヘッダーで要求し、一致したときだけ KV から削除して 204。トークン欠落・不一致・存在しないコードも 204（列挙防止） |

- **プライバシー / セキュリティ対策**:
  - `wrangler.jsonc` の `observability` は `enabled: true`, `logs.enabled: true`, **`logs.invocation_logs: false`**。短縮URL経路では目的地・コード・リクエストURLを一切ログ出力しません。
  - 目的地は `http:` / `https:` のみ許可。`javascript:` / `data:` / `file:`、ユーザー名・パスワード付き URL、制御文字、4,096 文字超を拒否。KV から読み出した値も再検証してからリダイレクト。
  - `POST` / `DELETE` は `Origin` または `Sec-Fetch-Site: same-origin` の少なくとも一方を必須とする同一オリジン検査（両方欠落した非ブラウザ呼び出しも 403）。他サイトの JavaScript や `curl` からリンク生成・削除不可。
  - 削除トークンは作成時に 24 バイトの乱数から生成し、KV には SHA-256 ハッシュのみ保存（`sd:{instance_id}:{code}`）。トークンを知る作成者だけが削除可能。
  - 短縮URLの全レスポンスに `Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Robots-Tag: noindex, nofollow, noarchive`、`X-Content-Type-Options: nosniff`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'` を付与。302 リダイレクトでも Referer を漏らさず、キャッシュや検索インデックスに残しにくい設計。
  - コードは推測不能な 11 文字（約 54.5 bit）。削除 API で失効可能。
  - 既知の限界: KV には目的地 URL が平文で保存されます（Cloudflare 側で AES 等の追加暗号化はしません）。短縮 URL を知る人は目的地へアクセスできます。共有する URL 自体に秘密情報を含めないでください。KV 無料枠は読み取り 100k/日・書き込み 1k/日。

### 5. ペアリング（ワンタイム招待 + OTP）

1. 端末 A で同期パネルを開き `[ 新規同期グループを作成 ]`。次に `[ 新しい端末を追加（ワンタイム招待） ]` を押します。
2. 有効期限（分）を確認して `[ 新しいURLを発行 ]` または初回発行。`https://<origin>/#invite=<groupId>.<inviteId>.<inviteSecret>` の QR / リンクと 6 桁 OTP が表示されます。
3. 端末 B はスマホ標準カメラで QR を読み取って URL を開くか、アプリ内の `[ QRを読み取る ]`、または招待リンクを貼り付けて `[ 招待を確認する ]`。**QR 読み取りだけでは参加せず**、必ず 6 桁の番号入力画面になります。
4. 端末 B がホスト画面の 6 桁 OTP を入力して `[ 番号を確認して参加 ]`。誤りは「残り 4 回」のように表示され、5 回失敗で招待が無効になります。
5. 成功すると端末 B は復号した同期キーを端末内に保存し、カーソル 0 からサーバーログを pull しつつ、ローカルドキュメント全体を 1 件の Yjs 更新として push します。双方のデータは CRDT で和集合になり、既存のトゥームストーンも保たれます。
6. ホスト側は招待が消費されたことを検知し、自動で新しい URL と OTP を発行します。参加後は `ONLINE` 表示になり、以降は OTP なしで自動同期します。

旧形式の `#sync=<key>` リンクは参加に使えません（App が旧形式として通知）。既存の同期設定済み端末は localStorage のキーでそのまま自動接続します。

### 6. 送信・受信ループ

- ローカル変更: `Y.Map("ops")` / `Y.Map("meta")` 更新 → Yjs 更新イベント → `SyncManager.broadcastUpdate()` → メモリ + IndexedDB アウトボックスへ追記 → 送信中ならまとめて `Y.mergeUpdates` → AES-GCM 暗号化 → push。
- push 成功後にだけアウトボックスから送信済みバッチを除去。失敗時は残して指数バックオフ（1 → 2 → 4 → 8 秒）で再試行。
- 受信: `pull?since=<cursor>&wait=1` → 各レコードを復号 → `Y.applyUpdate(..., REMOTE_ORIGIN)` → `opsMap.observe` → Rust `apply_ops` が LWW マージ → `snapshot` 更新 → cursor を localStorage に保存。メタ情報も同時に復元。
- 復号失敗・認証失敗は同期エラーで停止し再設定を促します。ネットワークエラーは `OFFLINE` / 再試行中として扱い自動復帰。
- ブラウザの `online` イベント・タブの可視化復帰でループを再起動。

### 7. プライバシー / 非表示 / 自動消去

- ブックマーク・リーディングの追加フォームに `[ 非表示（プライベート） ]` と `自動消去`（なし / 1分 / 5分 / 30分 / 1時間 / 6時間 / 24時間 / 7日 / 30日）。各行の `[ HIDE ]` / `[ UNHIDE ]` でも切替可能。
- 非表示アイテムは通常一覧・統計・タグ候補・検索対象から除外。一覧の `[ 非表示を表示 ]` でプライベートビューに切替。タブを離れる・画面を隠す・ページを離れると再ロック。
- 保護は任意:
  - パスワード: PBKDF2-SHA256 600,000 回で salt 付きハッシュを localStorage に保存（旧設定の iterations で検証し後方互換）。8 文字以上。解除時に照合。
  - パスキー: WebAuthn platform authenticator を `navigator.credentials.create/get` で登録・解除（対応端末のみ、任意）。パスワードと併用も可。
- 自動消去は通常表示のアイテムにも適用。1 秒間隔の期限チェックで Rust コアの削除 Op を発行し、同期相手にもトゥームストーンとして伝播します。
- 追加したメタ情報は `Y.Map("meta")` に保存され、E2EE 同期で他端末にも共有されます。

### 8. バックアップ / ブラウザ移行

- 設定画面（ヘッダーの `[ SET ]` またはサイドバー `[ 設定 / バックアップ / 移行 ]`）から実行。
- **BABEL NEST バックアップ**: ブックマーク・リーディング（タグ、非表示、期限、完了状態を含む）を JSON で書き出し。
  - 平文: `format: "neonmark-backup"` の JSON。
  - 暗号化: `format: "neonmark-encrypted-backup"`。PBKDF2-SHA256 600,000 回（salt 16 バイト）→ AES-GCM 256（IV 12 バイト、v2 は封筒ヘッダーを AAD に含む）。パスワードは **自動生成**（`XXXX-XXXX-XXXX-XXXX-XXXX` の 20 文字）または **任意設定**（8 文字以上）。v1 バックアップも復号可能。
  - 読み込み時は既存 URL と重複しないアイテムだけ追加。期限切れはスキップ。暗号化バックアップはパスワードを入力して復号。
- **ブラウザ移行**:
  - ブラウザから: Chrome / Firefox / Edge / Safari などが書き出す Netscape Bookmark HTML を読み込み、HTTP(S) の URL をブックマークとして追加（`TAGS` 属性も取り込み、`javascript:` 等は拒否）。
  - ブラウザへ: `BABEL NEST Bookmarks` / `BABEL NEST Reading List` フォルダを持つ Netscape Bookmark HTML を書き出し。ブラウザの「ブックマークをインポート」から取り込み可能。

### 9. 外観・リンク設定

- テーマ: デフォルト（端末のダーク/ライト設定に追従・変更をリアルタイム反映）/ ダーク / ライト / 完全な黒（OLED 向け `#000`）。CSS 変数で全画面を切替。軽快さを優先し、ブラー系エフェクトは使用しません。
- 言語: **日本語 / English**。設定画面の「外観」→「言語」で切り替え、`localStorage`（`neonmark.settings.v1.language`）に保存。`<html lang>` と `theme-color` も連動し、英語UIはオフラインでも利用可能（翻訳辞書は `public/locales/ja.json` / `en.json` をService Workerでprecache）。
- アクセントカラー: 7色プリセット＋**専用カラーピッカー**（色相・鮮やかさ・明るさスライダー、24色パレット、16進入力、プレビュー、モバイルではボトムシート表示）。16進入力は先頭の `#` を固定表示し、6桁の英数字だけを編集するため `#` が消えません（`#` 付きの貼り付けにも対応）。
- 設定は localStorage に保存され、ヘッダーの `[ SET ]` から変更。
- リンクの開き方（Android）:
  - **根本原因**: インストール済みPWAとブラウザが同じアプリパッケージだと、Chromium の `ExternalNavigationHandler.isNavigationToSelf()` が http(s) Intent を「自分自身への遷移」と判定し、ブラウザ本体を起動せず Custom Tab 内へ留めます。`target="_blank"`（新しいタブ）は元々この Custom Tab を開く挙動そのものです。
  - **解決策**: 別パッケージの極小ブリッジ **BABEL NEST拡張クライアント**（`dev.neonmark.client`、`neonmark-open://open?url=<encoded URL>` を既定ブラウザへ渡す機能と、共有メニューから `#save?` で自動保存する機能を統合した権限なしアプリ）を経由します。
    - PWAのリンク `href`: `intent://open?url=<encoded URL>#Intent;scheme=neonmark-open;package=dev.neonmark.client;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;S.browser_fallback_url=<encoded URL>;end`
    - 拡張クライアント未導入時は `S.browser_fallback_url` により従来のアプリ内表示へフォールバックするので、リンク自体は壊れません。
    - APK: [`releases/babel-nest-client-2.5.0.apk`](releases/babel-nest-client-2.5.0.apk)／本番からは `https://neonmark.0146828345034550217931361949287.workers.dev/downloads/babel-nest-client.apk`。旧Link Openerと共有ブリッジを統合（ランチャーアイコンなし・権限なし）。再ビルドは `scripts/build-extension-client.sh`。
  - **設定UIは最小限**: 「デフォルトのブラウザ」または「アプリ内」の2択だけ。ブラウザ名・パッケージを選ぶドロップダウンやブラウザ別の項目は持たず、BABEL NEST拡張クライアントが Android の既定ブラウザをそのまま開きます。
  - Android専用の補足（「BABEL NEST拡張クライアント経由で既定のブラウザを開きます」）は Android でのみ表示し、PC では表示しません。PC・iOS など Android 以外は `target="_blank"` の標準動作です。

### 10. 既存タグの流用

- ブックマーク・リーディング両方の追加・編集フォームに `REUSE TAGS` 候補を表示。クリックでタグ入力へ追加/削除。非表示・期限切れアイテムのタグは通常候補に含めません。
- リーディングリストにもタグを実装（`Y.Map("meta")` に保存）。タグチップで絞り込み、行の `[ TAGS ]` で編集可能。

### 11. クイック追加（PC拡張 / Android共有ターゲット）

- **PC拡張「BABEL NEST Extension」（Chrome / Edge / Firefox・Manifest V3）**: Chrome / Edge用は `extension/`、Firefox 140+用は `extension-firefox/` に同梱。ビルド不要で、Chrome / Edgeは「パッケージ化されていない拡張機能を読み込む」、Firefoxは `about:debugging#/runtime/this-firefox` の「一時的なアドオンを読み込む」からそのまま使えます（配布用ZIP: `releases/babel-nest-extension-1.7.0.zip` / `releases/babel-nest-extension-firefox-1.7.0.zip`）。ポップアップ下部の「接続先設定」からUI言語（日本語 / English）を切り替えられ、設定は拡張ストレージに保存されます。
  - `popup.js` は `browser` / `chrome` 両APIに対応し、Firefoxでは `permissions.request()` をユーザー操作から直接呼び出すよう調整しています。Firefox版は `browser_specific_settings.gecko.data_collection_permissions.required = ["none"]` を宣言（データ収集なし）し、AMO署名用の拡張IDを含みます。
  - ツールバーの拡張アイコンを押すと、現在のタブのURL・タイトルを取得し、タグと保存先（ブックマーク／リーディング）を選んで「BABEL NESTに追加」。
  - 追加時は**非表示のバックグラウンドタブ**で BABEL NEST に `#save?...` を渡して保存し、完了後にそのタブを閉じます。アプリのページには移動せず、ポップアップに「保存しました」と表示。既存の同期経路で他端末へ反映。
  - タグはカンマ `,`・読点 `、`・全角カンマ `，` 区切りに対応。全角英数字はNFKC正規化して半角小文字へ統一するため、全角入力でも既存タグ（半角）と一致します。BABEL NEST の既存タグをチップ表示し、クリックで追加/解除できます（バックグラウンドで取得・キャッシュ）。
  - 権限は `activeTab` / `storage` / `scripting` と既定オリジンの `host_permissions` のみ。独自ドメインへ変更した場合のみ、保存時にそのオリジンの許可を要求。ページ内容の常時監視・リモートコードなし。
  - 「非表示」チェックと「自動消去」（なし/1分/5分/30分/1時間/6時間/24時間/7日/30日）に対応。
  - ポップアップ下部の「接続先設定」で独自ドメイン等のアプリURLを変更可能（既定は本番 `workers.dev`）。
- **Android共有ターゲット（PWA）**: `manifest.webmanifest` の `share_target` で `/share-target` に POST。
  - Chrome / Edge に**WebAPKとしてインストールしたPWA**の共有メニューに「BABEL NEST」が表示されます（manifest・Service Worker側の登録は検証済み）。
  - Service Workerが `multipart/form-data` を端末内で読み取り、`#add?...` へ303リダイレクト。URL・タイトルはサーバーへ送信されません（オフラインでも動作）。
  - `text` にURLが含まれる共有（例: 「タイトル https://...」）にも対応し、URLとタイトルを抽出。
  - `target=reading` ならリーディングタブ、それ以外はブックマークタブを開いてフォームへ事前入力。
  - ハッシュは解析後すぐ `history.replaceState` で消去。`form-action` は同一オリジンのみ許可する `'self'` に変更。
  - **表示されない場合の原因**: Web Share Target は WebAPK としてのインストールが必要で、Vanadium / GrapheneOS など WebAPK を使わない環境や、`share_target` 追加前にインストールした PWA では共有先に登録されません（manifestのキャッシュ更新だけでは即時反映されないことがあります）。一度オンラインで開き直し、必要なら再インストールしてください。
  - **確実なフォールバック（統合Androidクライアント）**: **BABEL NEST拡張クライアント**（`releases/babel-nest-client-2.5.0.apk` / `/downloads/babel-nest-client.apk`）をインストールすると、共有メニューに「BABEL NEST拡張クライアント」が表示され、共有時にBABEL NESTのダークテーマに合わせた専用ダイアログ（タイトル編集、タグ入力、クライアント内で記憶した既存タグチップ、セグメント式の保存先、非表示スイッチ、自動消去チップ）を表示し、PC拡張と同じ `#save?` 自動保存経路で保存します（ブラウザのローカル保存領域は別アプリから直接書き込めないため、BABEL NESTの画面自体は開きます）。従来の Link Opener 機能（`neonmark-open://` を既定ブラウザへ転送）もこの1アプリに統合。権限なし・ネットワークアクセスなし。
  - **iOS SafariはWeb Share Target非対応**のため、iPhoneの共有メニューには出ません。

### 12. Androidクライアントの検証（AppVerifier）

`BABEL NEST拡張クライアント` は AppVerifier で検証しやすいよう、パッケージ名・署名証明書SHA-256・APKチェックサムを公開しています。Androidの設定画面「署名を確認」を押すと、パッケージ名と署名証明書ハッシュを表示し、AppVerifier用の2行テキストをワンタップでコピーできます。

- パッケージ: `dev.neonmark.client`
- 署名証明書 SHA-256（AppVerifier形式）: `29:CF:75:4D:75:B7:86:6C:FD:78:0D:11:5C:2E:08:A3:78:76:C6:E4:4E:DA:C7:91:1D:FF:82:26:B9:3D:7D:C8`
- AppVerifier用テキスト（この2行をコピーして「Verify from clipboard」）: `/downloads/babel-nest-client-verification.txt`

```text
dev.neonmark.client
29:CF:75:4D:75:B7:86:6C:FD:78:0D:11:5C:2E:08:A3:78:76:C6:E4:4E:DA:C7:91:1D:FF:82:26:B9:3D:7D:C8
```

- APK: `/downloads/babel-nest-client.apk`
- SHA-256: `/downloads/babel-nest-client.apk.sha256`
- `apksigner verify --print-certs` でも同じ証明書ハッシュを確認可能。リリース署名鍵（`~/.android/babelnest-release.jks`）と `~/.android/babelnest-release.properties` はリポジトリに含めず、各自の環境で管理してください。

---

## セキュリティ / プライバシー

- **Cloudflare が読めるもの**: ページ配信、接続元 IP、同期リクエストのタイミング・回数・暗号文サイズ、groupId、Bearer token（TLS 終端後）、保存された暗号文チャンクと seq、招待の verifier / wrappedKey / 有効期限 / 失敗回数、招待の proof（enroll 時）。上級オプションの短縮URLを有効化した場合のみ、目的地 URL と短縮コードも保存・参照されます。OTP そのものは送られません。短縮URL経路は invocation logs を無効化し、アプリ側でもログ出力しません。共有ターゲットの POST は Service Worker が端末内で処理し、拡張の `#add?` もフラグメントのみでサーバーへ送られません。
- **Cloudflare が読めないもの**: ブックマーク・リーディングの内容、タグ、非表示フラグ、期限などの同期内容（暗号鍵は端末内でのみ同期キーから導出）。招待の OTP と inviteSecret は端末内のみ。
- **限界**: Cloudflare はアプリの JavaScript 自体を配信します。配信コードの完全性は Cloudflare / ブラウザの信頼に依存します。同期キーを知る端末は内容を復号できます。QR と OTP を同一画面に出す場合、画面を盗み見た人には両方渡ります。
- **同期キーの保管**: `localStorage`（`neonmark.sync.v1`）に平文保存。端末やブラウザプロファイルを共有する場合は注意し、不要になったら同期パネルから解除（2 回押し）してください。解除してもサーバー上の暗号化ログは残り、他端末は引き続き利用できます。解除した端末の再参加には新しいワンタイム招待＋OTP が必要です。
- **鍵のローテーション / 失効**: アプリ内の自動ローテーションはありません。同期キーを失うとサーバー上のログは復号できません（アカウント回復なし）。完全に切り替える場合は新しい同期グループを作成し、全端末を招待し直してください。
- **ワンタイム招待のブルートフォース対策**: 6 桁 OTP は 5 回失敗で招待を削除し 429。失敗回数は Durable Object に永続化。招待の有効期限は最短 30 秒〜最長 24 時間。グループごとに有効な招待は 1 件で、再発行すると旧招待は無効。
- **非表示・プライバシー保護の範囲**: 非表示アイテムは通常一覧・統計・タグ候補・検索対象から除外され、パスワード / パスキー（WebAuthn・任意）でプライベートビューをロックできます。ただしパスワード / パスキーは**アプリ UI のロック**であり、IndexedDB / localStorage の保存内容やサーバー上の暗号文ログを追加で暗号化するものではありません。非表示・期限切れアイテムの履歴は CRDT のトゥームストーン、サーバー上の暗号化ログ、書き出し済みバックアップに残り得ます。真の消去が必要な場合は新しい同期グループへの移行とバックアップの破棄を行ってください。
- **ローカルデータ**: IndexedDB の内容はアプリ独自の暗号化をしていません（ブラウザ / OS の保護に依存）。同期キーも含め、端末のサイトデータ消去で失われます。
- **バックアップの注意**: 平文バックアップは非表示アイテムも含みます。暗号化バックアップの自動生成パスワードは書き出し時に一度だけ表示され、紛失すると復号できません。任意パスワードは 8 文字以上。
- **カメラ**: `getUserMedia` は QR スキャン画面のみ。映像は端末内の `decodeQR` にのみ使い、保存・送信しません。成功・離脱時にトラックを停止。
- **外部リソースなし**: アナリティクス、広告、CDN、外部フォント、トラッカーなし。Wasm・QR ライブラリは同梱。
- **依存関係の監査**: `npm audit` は 0 vulnerabilities（prod / dev とも）。開発時依存の推移依存は `package.json` の `overrides` で修正版（`glob@15.0.14` / `minimatch@11.0.27` / `tar@8.2.1`）に固定し、ビルド・Workerテスト・E2Eを通過済み。
- **セキュリティヘッダー** (`public/_headers`):
  - CSP: `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`
  - `Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=(), usb=(), …`
  - `Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Cross-Origin-Opener-Policy: same-origin`、`Cross-Origin-Resource-Policy: same-origin`、`Strict-Transport-Security`
  - `public/_headers` は `/*` の下に `ヘッダー名: 値` だけを書きます。コメント行を入れると本番 `wrangler deploy` が失敗するため、変更後は `npm run test:e2e` で `_headers` 適用も確認してください。
- **リンク遷移**: 通常は `target="_blank" rel="noopener noreferrer"`、PWA のアプリ内設定時のみ `_self`。`<meta name="referrer" content="no-referrer">`。CSP の `form-action` は共有ターゲット用に同一オリジンのみ許可する `'self'`。
- **公開 API の乱用対策**: `/api/*` は同一オリジン限定ですが、グループ作成自体に認証はありません。本番でレート制限が必要なら Cloudflare WAF / Rate Limiting を併用してください。1 グループあたり 100,000 更新、1 更新 1.5M 文字、1 リクエスト本文 1.7M 文字の上限があります。

---

## 使い方

1. **ブックマーク**: URL を入力して `[ + ADD BOOKMARK ]`。スキーム省略は `https://` を補完。タイトル空欄時はホスト名。タグはカンマ区切り（最大 8 件、小文字化・重複除去・空白は `-`）。`REUSE TAGS` から既存タグをクリックで流用可能。
2. **リーディングリスト**: `READING LIST` タブで追加、またはブックマークの `[ + READ ]` から投入。タグ・非表示・自動消去も設定可能。チェックボックス / `[ COMPLETE ]` で読了、`[ REOPEN ]` で未読へ。タグは行の `[ TAGS ]` で編集、タグチップで絞り込み。削除は 2 回押し（`[ DEL ]` → `[ SURE? ]`）。
3. **共有**: 各ブックマーク・リーディングのタイトル行にある共有アイコンを押すと、通常は元のURLを共有シートまたはクリップボードへ渡します。独自ドメインで上級オプションの短縮URLを有効化している場合のみ、`/{instance_id}/s/{code}` を発行して共有します。
4. **PC拡張 / Android共有から追加**: PCは `extension/` を読み込み済み拡張として登録し、ポップアップから保存先を選んで「BABEL NESTに追加」— アプリのページを開かずバックグラウンドで保存します。AndroidはPWAの共有先「BABEL NEST」（WebAPK対応環境）、または **BABEL NEST拡張クライアント** から追加できます。拡張クライアントは拡張機能と同じ `#save?` で自動保存し、外部リンクの既定ブラウザ転送も担います。
5. **同期の開始（ワンタイム招待）**:
   - 端末 A: ヘッダーの `[ SYNC ]` → `[ 新規同期グループを作成 ]` → `[ 新しい端末を追加（ワンタイム招待） ]`。表示された QR / リンクと 6 桁の番号を端末 B へ渡します。
   - 端末 B: QR をカメラで読む、リンクを開く、または同期パネルで QR をスキャン / 招待リンクを貼り付け → **6 桁の番号を確認して入力** → `[ 番号を確認して参加 ]`。
   - 両端末に `ONLINE` と表示され、データが統合されれば完了。次回からアプリを開くだけで自動同期します（OTP 不要）。
   - 有効期限は 1〜1440 分で設定可能。期限切れ・使用済みになるとホスト画面で自動的に新しい URL と番号が発行されます。
6. **状態表示**:
   - ヘッダー: `ONLINE`（接続・同期可能）、`OFFLINE`（オフラインまたは再試行中）、`ERROR`（要再設定）、`SETUP`（未設定）。
   - 同期パネル: グループ ID の先頭 6 文字、送信待ち件数、最終同期時刻、ワンタイム招待の QR / リンク / 番号 / 残り時間。
7. **解除**: 同期パネルの `[ 同期を解除 ]` を **3 秒以内に 2 回押す**。1 回目はアームのみ、2 回目で解除。この端末の同期設定と未送信キューを削除し、ローカルデータとサーバー上の暗号化ログは残ります。
8. **再参加**: 解除した端末は、既存端末が新しく発行したワンタイム招待＋OTP で再参加すると、サーバー上の履歴と解除中のローカル編集がマージされます。
9. **非表示 / プライベート**: 追加フォームの「タイトル・タグ・オプション」内にある非表示チェック、または各行の「非表示」から設定。一覧の「非表示」ボタンから非表示ビューを表示。設定でパスワード・パスキー、タグの非表示を任意設定可能。`自動消去` を選ぶと期限後に通常表示・非表示を問わず削除。
10. **設定 / バックアップ / 移行** (ヘッダーの `[ SET ]` またはサイドバー):
   - 外観: 言語（日本語 / English）、デフォルト（端末設定）/ ダーク / ライト / 完全な黒、アクセントカラー（プリセット＋専用カラーピッカー）。
   - リンクの開き方: Android は Intent の `href`、BABEL NEST拡張クライアント経由で既定ブラウザへ。設定はデフォルトのブラウザ／アプリ内の2択。拡張クライアント未導入時は従来のアプリ内表示にフォールバック。デスクトップ・iOS は新規タブ。
   - バックアップ: 平文 / 暗号化 JSON の書き出し、読み込み（追加マージ、重複 URL スキップ）。暗号化は自動生成 or 任意パスワード。
   - ブラウザ移行: ブックマーク HTML のインポート / エクスポート。
11. **インストール**: Chrome / Edge は `beforeinstallprompt` を捕捉して `[ + INSTALL APP ]`、iOS Safari は「共有 → ホーム画面に追加」を案内。

---

## セットアップ

### 必要環境

- **Node.js 22 以上**（確認: v22.24.0）
- 同梱済み Wasm を使うだけなら Rust 不要
- `npm run build` で Wasm から再ビルドする場合: Rust（1.100 で確認）＋ `rustup target add wasm32-unknown-unknown` ＋ `wasm-pack`（0.15.2 で確認）＋ ネイティブリンカ
- `npm run deploy` / `npm run cf:dev` には Cloudflare アカウント（`npx wrangler login`）が必要（ローカル `cf:dev` 自体はログイン不要）

### コマンド

```bash
npm install

npm run dev          # Vite dev（http://localhost:5173、Worker API なし）
npm run build        # Wasm 再ビルド + wasm-opt -Oz → vite build
npm run build:wasm   # Rust → Wasm → scripts/optimize-wasm.mjs
npm run build:web    # 同梱 Wasm のまま vite build のみ
npm run preview      # dist を http://localhost:4173 で配信（Worker API なし）
npm run cf:dev       # ローカル Worker + DO + 静的アセット（http://localhost:8788）
npm run deploy       # build:web → wrangler deploy
npm run deploy:only  # ビルド済み dist をそのまま wrangler deploy

npm run check        # svelte-check
npm run test:core    # Rust ユニットテスト 14 件
npm run test:worker  # Worker / Durable Object / 短縮URL テスト 12 件（node --test）
npm run test:e2e     # wrangler dev を自動起動して E2E 64 チェック
```

初回のみ E2E 用ブラウザを導入してください。

```bash
npx playwright install chromium
```

`npm run test:e2e` は `dist/index.html` が必要です（先に `npm run build:web` か `npm run build`）。既定では `wrangler dev` を一時ディレクトリの永続化領域で自動起動し、終了時に停止します。既存サーバーをテストする場合は `E2E_BASE_URL=https://<デプロイ URL> npm run test:e2e`、スクリーンショット保存は `E2E_SHOT_DIR=/tmp/neonmark-shots npm run test:e2e` を使います。

> **カメラ QR の E2E**: `ffmpeg` と `rsvg-convert` がある環境では、招待リンクの QR を Y4M 動画に変換し、Chromium の fake webcam で端末 B のカメラ入力に流し込みます。`getUserMedia` → `decodeQR` → OTP 確認画面到達までを検証します（無い環境では招待リンクを直接開いて OTP 確認フローを検証）。

### Cloudflare へのデプロイ

```bash
npm install
npx wrangler login        # 初回のみ
npm run deploy            # build:web で dist を生成して wrangler deploy
# すでにビルド済みの dist をそのまま出す場合
npm run deploy:only
```

- `wrangler.jsonc` に単一 Worker（`worker/index.js`）・Static Assets（`./dist`）・Durable Object（`SYNC` / `SyncRoom`、SQLite バックエンド）・Workers KV（`SHORTLINKS`）・`run_worker_first: true`・`workers_dev = true`・`preview_urls = false`・`observability`（`invocation_logs: false`）を設定済みです。
- 初回デプロイで DO のマイグレーションも適用されます。旧バージョンからの更新時は `v2` マイグレーションで `SignalingRoom` が削除されます。
- 短縮URL用の KV namespace（`SHORTLINKS`）は各自の Cloudflare アカウントで作成してください。`wrangler.jsonc` の `kv_namespaces[0].id` はプレースホルダー（`00000000000000000000000000000000`）になっているため、`npx wrangler kv namespace create SHORTLINKS` の出力IDに置き換えます。既定の `shortener.config.js` では短縮URLは無効です。追加の R2 / D1、TURN キーや Secret の設定は不要です。KV 無料枠（読み取り 100k/日・書き込み 1k/日）内で運用します。
- Cloudflare ダッシュボードの **Workers & Pages** から Git 連携で自動デプロイする場合は、ビルドコマンド `npm run build:web`、出力 `dist`、デプロイコマンド `npx wrangler deploy` を指定します。
- デプロイ後の `https://<name>.<subdomain>.workers.dev`（またはカスタムドメイン）を開くだけです。

### ローカルホストでの確認

| 環境 | 起動 | ローカル CRUD / IndexedDB | 同期（Worker + DO） | カメラ QR |
| --- | --- | --- | --- | --- |
| Worker ローカル | `npm run build:web && npm run cf:dev`（8788） | ○ | ○（ローカル DO） | ○（localhost） |
| Vite dev | `npm run dev`（5173） | ○ | ✕（API なし。作成・参加はエラー） | ○（localhost） |
| Vite preview | `npm run preview`（4173） | ○ | ✕（API なし） | ○（localhost） |
| Android Web サーバーアプリ（静的） | `dist` を localhost 配信 | ○ | ✕ | ○（localhost のみ） |
| Cloudflare 本番 | `npm run deploy` | ○ | ○ | ○（HTTPS） |

- **同期を使うには Worker 上で動かす必要があります。** Vite dev / preview / 静的配信ではローカル機能と PWA オフライン起動は動きますが、同期グループの作成・招待・参加はサーバー API が無いためエラーになります。
- スマホ実機で試す場合は、Cloudflare にデプロイした URL を開くのが最短です。ローカル Worker を試す場合は `npm run cf:dev` + `cloudflared tunnel --url http://localhost:8788`、または Android の `adb reverse tcp:8788 tcp:8788` + `http://localhost:8788` を使います。
- `http://192.168.x.x:8080` のような LAN の平文 HTTP では、カメラ・Web Crypto・Service Worker が動きません（HTTPS または localhost が必要）。

---

## テスト詳細

### Rust: `npm run test:core` → 14 passed

URL 正規化、危険・不正 URL 拒否、タグ正規化、タイトル生成、CRUD、HLC 単調性、LWW の可換性・タイブレーク、トゥームストーン、偽造 Op 拒否、復元、25 件規模のストレステスト。

### Worker / Durable Object: `npm run test:worker` → 12 passed

`tests/sync-worker.test.mjs` が `worker/index.js` と `worker/sync-room.js` を直接テストします。

- groupId が token の SHA-256 と一致すること、token そのものや認証状態を保存しないこと
- push / pull の順序保証、誤 token が 404 になること
- long-poll が push で即時起床すること
- メソッド・payload・cursor・token の入力検証
- 130,000 文字の大 payload が 60,000 文字チャンク 3 個に分割され、pull で完全に再構成されること
- Worker の同一オリジン検査（403）と `/api/sync` の Durable Object ルーティング
- ワンタイム招待: proof 検証、誤り 403＋残り回数、5 回失敗で 429＋招待削除、成功時のみ wrappedKey を返して一度きり消費、再試行 404
- 招待の有効期限（期限切れで 410 / status expired）、TTL 範囲検証（30〜86,400 秒）、グループ token 認証、招待の置換
- 認証付き `DELETE /api/sync/:groupId` がグループの暗号文・招待・seq を全削除し、誤 token は 404、GET は 405 になること
- 短縮URL: 既定で無効（workers.dev / 非一致ホストでは404・KV書き込みなし）、独自ドメイン設定時のみ有効、`wrangler.jsonc` の observability / KV 設定、インスタンスID解決、11文字コードの文字種、POST→KV保存→GET 302（プライバシーヘッダー）→DELETE で失効、危険URL・クロスオリジン書き込み・不正メソッド/パスの拒否、Static Assets へフォールバックしないこと

### E2E: `npm run test:e2e` → 64 checks passed

- **Budget**: 下記「バンドルサイズ」参照。JS + Wasm、SW ランタイム込みの両方で 520,000 B 以下を検証
- **Phase 1**: 入力エラー、正規化、検索/タグ/並び替え、編集（成功・失敗・Escape）、2 段階削除、リーディングリストの追加・重複防止・完了・再オープン・削除、リロード後の IndexedDB 復元
- **Phase 2（`wrangler dev` 上）**:
  - 不正な招待リンクの拒否、同期グループ作成、招待リンクが長期キーを含まないこと、6 桁 OTP と QR に OTP が含まれないこと、カスタム TTL の保存
  - **自動 URL 再発行**: 有効期限切れ（クライアント期限を短縮して検証）と、新端末による使用済み消費の両方で、ホストが新しいリンクと番号を自動発行すること
  - 偽カメラで端末 B が QR 読み取り → **OTP 確認画面で停止**（自動参加しない）→ 誤 OTP で残り 4 回表示 → 正しい OTP で参加（無い環境では招待リンクから同じフロー）
  - 既存データを持つ 2 端末の CRDT 和集合（ブックマーク・リーディング・タグ）
  - **E2EE / 招待検査**: 全 API が `push|pull|invite|enroll` のみ、push は暗号文のみ、招待登録は verifier + wrappedKey + TTL のみ、enroll は inviteId + proof のみで Authorization なし、raw 同期キー / OTP がどの API リクエストにも現れない、旧 `/api/ice`・`/api/rooms` が呼ばれない
  - リアルタイム更新 A→B、読了同期 B→A、削除トゥームストーン B→A、同時追加の収束
  - A・B 双方のリロード後、再確認なしで自動再接続し、新規変更を再び同期できること
  - **片側だけ起動**: B を閉じている間に A で追加 → A を閉じる → B を後から開くとサーバーログから再現。逆方向も検証
  - **オフラインアウトボックス**: オフライン中に追加 → 送信待ち 1 件でアプリを閉じる → オンラインで再起動すると自動送信され、後から開いた他端末に反映
  - **明示的解除**: 1 回目のクリックでは `data-armed=true` になるだけで解除されず、2 回目で解除。解除後はローカル編集が相手へ送られず、リロードしても未設定のまま。ローカルデータは保持
  - **再参加**: 既存端末が新しいワンタイム招待を発行 → 解除端末がリンク＋OTP で再参加 → サーバーログと解除中のローカル編集がマージされ双方 10 ブックマークで収束
- **Phase 3 / セキュリティヘッダー**: CSP（`wasm-unsafe-eval` のみ・`unsafe-eval` なし）、Permissions-Policy（カメラのみ許可）、Referrer-Policy、X-Frame-Options、COOP の適用、manifest・アイコン・iOS メタタグ、カスタム Service Worker の制御と precache（14 エントリ、wasm/html/css/js/icons/locales）、モバイル表示、オフライン再読み込み、オフライン中の追加
- **Phase 4（設定・プライバシー・バックアップ・移行）**:
  - デフォルト（端末のライト/ダーク変更に追従）/ ライト / ダーク / 完全な黒テーマ、言語（日本語 / English）切替と永続化、専用カラーピッカー、リロード後の永続化
  - PWA 判定（standalone）でリンク既定 `_blank` → 設定で `_self` → `_blank` に戻せること、通常ブラウザでは常に `_blank` であること
  - Android UA の PWA で **BABEL NEST拡張クライアント経由**（`scheme=neonmark-open;package=dev.neonmark.client;` + 元URLの `browser_fallback_url`）になり、`target="_self"` でネイティブ渡しされること。ブラウザ選択ドロップダウンが無いこと、設定にブラウザ名が出ないこと、Androidのみ補足が出ること、アプリ内モード、PCでAndroid専用補足が出ないこと、通常ブラウザの `_blank` も検証
  - 既存タグのサジェスト流用（ブックマーク→リーディング、リーディング→ブックマーク）、リーディングタグの追加・編集・フィルタ・統計反映
  - 非表示ブックマーク / リーディングの通常一覧・統計・タグ候補からの除外、保護なしのプライベート表示、パスワードロック（誤パスワード拒否・正パスワード解除・タブ移動で維持・離脱で再ロック）、パスワード解除の 2 回クリック確認
  - バックアップ由来の期限付き通常アイテムが期限後に自動消去されること
  - 平文 / 暗号化バックアップ書き出し、暗号化の PBKDF2-SHA256 + AES-GCM・平文非含有、自動生成パスワード（20 文字）・任意パスワード、誤パスワード拒否、正パスワードでの復元（非表示・読了・タグ保持）、任意パスワード暗号化の復元
  - ブラウザ HTML 書き出し（Netscape 形式、タグ・リーディングフォルダ含む）、ブラウザ HTML インポート（TAGS 取り込み、`javascript:` 拒否）
  - ブックマーク・リーディング双方の共有ボタンが既定で元のURLを共有し、短縮URL APIが既定で404（無効）であること
  - PC拡張の `#add?` ディープリンク（URL・title・text・target・tags）がブックマーク／リーディングフォームへ事前入力され、ハッシュが消去されること
  - `#save?` がフォームを開かず自動保存され、全角カンマ・全角タグが処理され、既存タグ一覧が拡張向けに公開されること
  - ヘッダーの再読み込みボタンでアプリを再読み込みできること
  - 共有ダイアログがQRコード・URLを表示し、QRのPNG画像を保存できること
  - PC設定で拡張機能ZIP、Android設定で拡張クライアントAPKのダウンロードリンクが表示されること
  - タグなしフィルター、既定のURL非表示、拡張ディープリンクの非表示・自動消去が動作すること
  - オフライン時に `/share-target` へのPOSTをService Workerが端末内で処理し、追加フォームへ事前入力して保存できること
  - モバイルでスクロール後にリロードしても先頭へ戻り、固定ヘッダーが統計・タブを覆わないこと
  - 初期化が既定で折りたたまれ、展開＋3回クリック（重大な操作 → 本当に初期化しますか？ → 後悔しませんね？）でのみ実行され、黄色い警告アニメーション・ボタン揺れ・localStorage/IndexedDB/同期設定の消去まで確認すること

---

## バンドルサイズ（実測）

`npm run build:web` 後の `dist/` 実測値。**JS + Wasm 合計 520,000 bytes 以下**（Service Worker ランタイム込みでも以下）を満たしています。最新値は `npm run test:e2e` の `[0/5] Bundle budget` で確認してください。

| ファイル | 生サイズ |
| --- | ---: |
| `assets/index-*.js`（アプリ + Svelte + Yjs + QR + 同期/招待/バックアップ/プライバシー/設定/共有/QR/カラーピッカー/多言語/共有ターゲット） | 344,105 B |
| `assets/neonmark_core_bg-*.wasm`（Rust コア、wasm-opt -Oz 済み） | 166,332 B |
| **JS + Wasm 合計** | **510,437 B** |
| Service Worker（カスタム `sw.js`、共有ターゲット処理・precacheマニフェスト込み） | 2,851 B |
| **SW 込み合計** | **513,288 B** |

> Workbox ランタイム（約 17 KB）を廃止し、`vite-plugin-pwa` の `injectManifest` で自作の最小 Service Worker（`src/sw.js`）に precache マニフェストを注入しています。precache は重複を除いた 14 エントリ（日英の翻訳JSONを含む）。予算上限まで残り 6,712 B のため、機能追加時は必ず Budget チェックを確認してください。

---

## 既知の制約・注意点

- **同期ログは追記型**: 1 グループ 100,000 更新まで。上限到達時はエラーになり、同期の解除・再設定が必要です。自動コンパクションは未実装です。
- **招待の同時利用**: グループごとに有効な招待は 1 件で、新しく発行すると以前の招待は無効になります。複数端末を追加する場合は 1 台ずつ招待してください。
- **同期キーの失効**: アプリ内に鍵ローテーションはありません。端末を解除しても他の端末は同じ鍵で利用を続けます。解除した端末の再参加・新規端末の追加には、既存端末が発行するワンタイム招待＋OTP が必要です。
- **サーバー上のログ削除**: アプリからサーバーログを削除する UI はありません。解除は端末側の設定削除です。完全に新しいグループへ移行したい場合は新規グループを作成して全端末を招待し直してください。
- **バックグラウンド同期なし**: アプリを閉じている間は push / pull しません。変更はサーバーに保存され、次回アプリを開いたときに取得・再現されます。プッシュ通知もありません。
- **同一端末の複数タブ**: IndexedDB を共有しますが、タブ間のライブ同期や同期設定の排他制御はしていません。同期を使うときは 1 タブで運用してください。
- **非表示・自動消去の限界**: パスワード / パスキーはアプリ UI のロックであり、ローカルデータや同期ログを暗号化するものではありません。非表示・期限切れアイテムの履歴は CRDT のトゥームストーン、サーバー上の暗号化ログ、書き出し済みバックアップに残り得ます。真の消去が必要な場合は新しい同期グループへの移行とバックアップの破棄を行ってください。
- **パスキー**: WebAuthn platform authenticator が使える環境（HTTPS / localhost、対応端末）でのみ登録可能。E2E ではボタン存在のみ確認し、実機のパスキー認証自体は自動検証していません。
- **バックアップのパスワード**: 自動生成パスワードは書き出し時に一度だけ表示されます。紛失すると復号できません。平文バックアップは非表示アイテムも含むため保管に注意してください。
- **クロック**: 競合解決は概略 LWW。極端に未来の時計は `ts` 上限（西暦 3000 年）で検証。時計ずれが大きいと LWW の優先順位に影響します。
- **データの所在**: IndexedDB / localStorage はオリジン単位。サイトデータ消去で失われます。設定画面から平文/暗号化 JSON バックアップの書き出し・復元、ブラウザ HTML との相互移行が可能です。同期そのもののバックアップはありません。
- **配信パス**: manifest / Worker はルート（`/`）前提。サブパス配信は `vite.config.ts` の `base` や Worker ルーティング変更が必要です。
- **iOS / PWA**: `beforeinstallprompt` は使えないため共有メニュー案内を表示。**iOS SafariはWeb Share Target非対応**のため共有メニューへの追加は不可。Service Worker は Vite dev では登録されません。`autoUpdate` のため新バージョンは次回読み込みで反映されます。
- **PC拡張の配布**: Chrome / Edge版は `extension/`、Firefox 140+版は `extension-firefox/` を読み込み済み／一時アドオンとして利用できます。ストア公開は未実施で、公開には開発者アカウントと審査が必要です。Firefoxで恒久的にインストールするにはAMOでの署名が必要です。
- **カメラ**: `getUserMedia` は HTTPS または localhost でのみ動作。使えない場合は招待リンクをコピー＆ペーストして OTP を入力できます。
- **Wasm 再ビルド**: wasm-pack 同梱の古い wasm-opt は Rust 1.100 の bulk-memory 命令に非対応のため、`Cargo.toml` で `wasm-opt = false`、代わりに npm 版 `wasm-opt -Oz`（devDependency）を `scripts/optimize-wasm.mjs` で実行しています。`strip = true` による `target_features` 警告は出ますが動作に影響ありません。npm 版 `wasm-opt` のネイティブバイナリは環境により `@wasm-opt/linux-x64` 等の追加が必要です。

---

## ディレクトリ構成

```
babel-nest/
├── core/                       # Rust 業務コア（cdylib + rlib）
├── worker/
│   ├── index.js                # Worker entry: /api/sync・短縮URLルーティング + Static Assets fallback
│   ├── shortener.js            # 独自ドメイン限定の上級オプション短縮URL API（302・同一オリジン検査・URL検証）
│   ├── sync-room.js            # SyncRoom Durable Object（認証・招待・暗号文ログ・long-poll）
│   └── http.js                 # JSON レスポンスヘルパー
├── src/
│   ├── app.css / main.ts / App.svelte / sw.js（カスタム Service Worker）
│   ├── lib/
│   │   ├── wasm/pkg/           # 最適化済み wasm-bindgen 出力（wasm-opt -Oz）
│   │   ├── store.svelte.ts     # 状態、Yjs/IndexedDB、メタ情報、設定、プライバシー
│   │   ├── shortlink.ts        # URL共有（通常は元URL、独自ドメイン有効時のみ短縮URL）・Web Share / クリップボード
│   │   ├── share target / deep link は src/sw.js と App.svelte の #add? ハンドラで処理
│   │   ├── sync.svelte.ts      # 同期キー導出、AES-GCM、アウトボックス、long-poll、招待 API
│   │   ├── invite.ts           # ワンタイム招待生成、proof/ラップ鍵導出、claim
│   │   ├── backup.ts           # 平文/暗号化バックアップ、PBKDF2+AES-GCM、ブラウザ HTML 移行
│   │   ├── expiry.ts           # 自動消去の選択肢・期限表示
│   │   ├── db.ts               # IndexedDB（Yjs スナップショット + 送信キュー）
│   │   ├── qr.ts               # QR SVG 生成
│   │   ├── errors.ts / format.ts / ids.ts / origin.ts / tap.ts / types.ts
│   └── components/             # Header(topbar), StatsBar, Bookmark/Reading panels, Add forms, ViewToggle, SyncOverlay, SettingsOverlay, PrivateAccessBar, TagSuggest, Scanner, QrCode, Toast
├── extension-client/           # Android統合クライアント（dev.neonmark.client、リンク転送＋共有保存ダイアログ＋非表示/自動消去）
├── extension/                  # BABEL NEST Extension（Chrome / Edge用 Manifest V3 保存拡張、非表示/自動消去対応）
├── extension-firefox/          # BABEL NEST Extension for Firefox（Firefox 140+用 Manifest V3、共通ポップアップUI）
├── releases/                   # ビルド済みAPK（BABEL NEST拡張クライアント）/ 拡張ZIP / 検証情報
├── themes/                     # 廃止したスペシャルテーマの保管庫（テーマ別CSS/JSON/プレビュー画像、ビルド対象外）
├── public/_headers             # CSP / Permissions-Policy 等（Workers Static Assets が適用）
├── public/downloads/           # BABEL NEST拡張クライアントAPK / 検証情報 / チェックサム配布
├── scripts/
│   ├── build-extension-client.sh # Android拡張クライアントAPK・検証情報・SHA-256生成
│   └── optimize-wasm.mjs         # wasm-opt -Oz
├── tests/
│   ├── e2e.mjs                 # wrangler dev を自動起動する E2E（64 チェック）
│   └── sync-worker.test.mjs    # Worker / Durable Object / 短縮URL テスト（12 テスト）
├── shortener.config.js         # 短縮URL上級オプション設定（既定無効、独自ドメイン限定、instance_id）
├── wrangler.jsonc              # Worker + Static Assets + DO + KV + observability 設定
├── vite.config.ts              # Vite + Svelte + VitePWA（injectManifest）
├── package.json / tsconfig.json / svelte.config.js / index.html
└── dist/                       # ビルド済み PWA（Worker が配信）
```

---

## デザインガイドへの対応

| ガイド | 実装 |
| --- | --- |
| 配色: Chromium/Firefox に馴染む中立ダーク / ライト / 完全な黒 | 既定アクセント `#8ab4f8`、任意アクセントカラー。CSS 変数で切替 |
| フォント: システムUIフォント | Segoe UI / Roboto / Noto Sans JP など。日本語も自然な字形 |
| 余白: 16px グリッド、コンポーネント間 24px | `--space-2: 16px` / `--space-3: 24px` |
| モーション: 150ms ease-out、過剰なアニメーション禁止 | `--dur: 150ms` / `--ease: ease-out`。ループアニメーションなし。`prefers-reduced-motion` 対応 |
| フラットで静かなブラウザ風UI | 背景グリッド・装飾枠を廃止し、8〜14pxの角丸、控えめな1px罫線、余白重視 |
| タクタイル: タップ時 `scale(0.98)` + ハプティクス | `:active { transform: scale(0.98) }`、`tap()` → `navigator.vibrate(8)` |
| UX / アクセシビリティ | タブ・ダイアログ・フォームのセマンティクス、フォーカストラップ、Escape、`aria-live`、スキップリンク、44px 前後のタップ領域。重要操作は 2 回クリック / 2 回押しで確認 |

---

## ライセンス

MIT（`LICENSE` を参照）。主な依存: Svelte (MIT), Yjs (MIT), idb (ISC), qr (MIT/Apache-2.0), vite-plugin-pwa / Workbox (MIT), Wrangler / Cloudflare Workers (MIT/Apache-2.0), wasm-opt (MIT)。
