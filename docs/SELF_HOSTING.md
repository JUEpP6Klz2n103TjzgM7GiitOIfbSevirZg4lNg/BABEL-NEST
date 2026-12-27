# 自己ホストガイド

BABEL NEST は次の2通りで運用できます。

1. **Cloudflare Workers**（公開版と同じ構成）: Static Assets + Durable Objects + KV
2. **standalone Node サーバー**: Node 22 + 同梱 SQLite（Docker イメージあり）

どちらも PWA の配信と `/api/sync/*` の同期 API を提供します。データは端末で暗号化されてからサーバーへ送られるため、サーバー側でブックマークの中身は読めません。

---

## 1. Cloudflare Workers

### 必要なもの

- Node.js 22（`.nvmrc`）と npm
- Cloudflare アカウント
- `wrangler`（devDependency として同梱）

### 手順

```bash
npm ci
npx wrangler login

# 短縮URLを使わない場合も SHORTLINKS バインディング用に KV を作成します
npx wrangler kv namespace create SHORTLINKS
# 出力された id を wrangler.jsonc の kv_namespaces[0].id に設定
# （リポジトリにはプレースホルダー 00000000000000000000000000000000 が入っています）

npm run build:web
npm run deploy
```

- `wrangler.jsonc` は `SYNC`（Durable Object / SQLite class）、`SHORTLINKS`（KV）、`ASSETS`（`dist/`）を使います。
- 本番用の KV ID をコミットしないでください。CI では `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` を GitHub Secrets などに置き、`wrangler deploy` 時に設定します。
- 独自ドメインを割り当てる場合は Cloudflare の Custom Domain を使い、`PUBLIC_ORIGIN` 相当の URL を各クライアントに設定します。
- 公開 Worker はグループ作成に認証がないため、本番運用では Cloudflare の Rate Limiting / WAF を `/api/sync/*/push`・`/api/sync/*/invite`・`/api/sync/*/enroll` に設定することを推奨します（詳細は [TECHNICAL.md](TECHNICAL.md)）。
- ショートURL（上級オプション）は既定で無効です。有効化する場合は `shortener.config.js` を編集し、細かい注意点は [TECHNICAL.md](TECHNICAL.md) の「上級オプション」を参照してください。

---

## 2. standalone Node サーバー

`server/` に Cloudflare Workers と同じ API を提供する小さな Node サーバーがあります。`worker/` の同期ロジック（Durable Object クラス）をそのまま利用し、SQLite に永続化します。追加の npm 依存はありません（Node 22 の組み込み `node:sqlite` を使用）。

### 必要環境

- Node.js 22 以上
- ビルド済みの `dist/`（`npm run build:web`）
- 永続ボリューム（SQLite 用）

### ローカル起動

```bash
npm ci
npm run build:web
cp .env.example .env   # 値は好みで調整（サーバーは .env を自動読み込みしません）
export PUBLIC_ORIGIN=http://localhost:8788
npm run start
```

`http://localhost:8788` で PWA と API が起動します。`GET /healthz` が `ok` を返せば生存確認できます。テストは `npm run test:server` です。

### 環境変数

| 変数 | 既定値 | 説明 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 待ち受けアドレス |
| `PORT` | `8788` | 待ち受けポート |
| `DATA_DIR` | `./data` | SQLite ファイル（`babel-nest.sqlite`）の保存先 |
| `DIST_DIR` | `./dist` | ビルド済み PWA の配信元 |
| `PUBLIC_ORIGIN` | （空） | ブラウザから見える正確なオリジン（例: `https://nest.example.com`）。HTTPS リバースプロキシの背後では **必須** |
| `SHORTENER_ENABLED` | `false` | 短縮URL API（独自ドメイン時のみ）。フロント側の `shortener.config.js` も変更して再ビルドが必要 |
| `SHORTENER_CUSTOM_DOMAIN` | （空） | 短縮URLを有効にするホスト名 |
| `SHORTENER_INSTANCE_ID` | （空） | 短縮URLのインスタンス ID（省略時はホスト名から導出） |

### Docker / Docker Compose

```bash
docker compose up -d --build
# または
docker build -t babel-nest .
docker run -d --name babel-nest -p 8788:8788 \
  -e PUBLIC_ORIGIN=https://nest.example.com \
  -v babel-nest-data:/data \
  babel-nest
```

- `Dockerfile` はマルチステージビルドで、実行イメージには `dist/`・`server/`・`worker/` のみが入ります（実行時の npm インストール不要）。
- データは `/data/babel-nest.sqlite` に保存されます。ボリュームを永続化してください。
- `docker compose` の既定は `PUBLIC_ORIGIN: http://localhost:8788` です。本番では必ず実際の HTTPS オリジンに変更してください。

### リバースプロキシ（HTTPS）

Nginx / Caddy などの TLS 終端の背後に置く場合は、次を満たしてください。

- `PUBLIC_ORIGIN` をブラウザが開く URL（例: `https://nest.example.com`）と完全に一致させる（API の `Origin` 検査に使用）
- `Host` / `X-Forwarded-*` をそのまま渡す（`PUBLIC_ORIGIN` を設定していれば Host は必須ではありません）
- 長いポーリング（最大20秒）を通すため、プロキシの read timeout を 30 秒以上にする
- リクエストボディ上限は 4MB 程度（同期ペイロード上限は約 1.5M 文字）

### データとバックアップ

- 保存先は `DATA_DIR/babel-nest.sqlite`（WAL モードのため `-wal` / `-shm` が併存します）。
- バックアップはコンテナ停止後にファイルをコピーするか、SQLite のオンラインバックアップ（`sqlite3 babel-nest.sqlite ".backup backup.sqlite"`）を使ってください。
- 同期ログ・招待情報・短縮URL（有効時）が含まれます。端末側のブックマークは暗号化された状態で保存されています。
- アカウント認証はありません。1 インスタンス = 1 データベースで運用し、複数プロセスで同じ SQLite を共有する構成には対応しません（`SyncRoom` の排他・待機はプロセス内メモリのため）。
- サーバー側で追加の暗号化（保存時のディスク暗号化など）やアクセス制限が必要な場合は、ホスト OS / リバースプロキシ / Cloudflare Access などで行ってください。

### クライアント（拡張・Android）の接続先

- **ブラウザ拡張**: ポップアップ下部の「接続先設定」で URL を変更できます（初回保存時にそのオリジンへの権限を要求します）。同梱の既定 URL を変えたい場合は、`extension/popup.js` の `DEFAULT_APP_URL` と `extension*/manifest.json` の `host_permissions` を変更して再パッケージしてください。
- **Android クライアント**: `extension-client/app/src/main/java/dev/neonmark/client/ClientActivity.java` の `DEFAULT_APP_URL` を変更して再ビルドします。
- **PWA**: 配信 URL をそのまま開きます。ルートパス（`/`）配信が前提です。サブパス配信は `vite.config.ts` の `base` や Worker ルーティングの変更が必要です。

### 制限・注意点

- Node 22 の `node:sqlite` は起動時に ExperimentalWarning を出すことがありますが動作します（Node 22.24 で確認）。
- 公開 Worker と同様、グループ作成自体に認証はありません。一般公開する場合はレート制限やアクセス制限を併用してください。
- Cloudflare 版の自動招待更新（4秒ポーリング）などのクライアント側挙動はそのまま動きますが、サーバー側の可観測性（ログ・メトリクス）は独自に用意してください。
