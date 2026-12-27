# API 仕様

最終更新: 2026-12-27

ベース URL は配置先のオリジン（例: `https://neonmark.example`）。すべて JSON API で、レスポンスは `Cache-Control: no-store` と `X-Content-Type-Options: nosniff` を返します（短縮URLの GET リダイレクトを除く）。

## 1. 認証とオリジン検査

### グループ認証

- クライアントは 32 バイトのランダムな同期キーから次を導出する（`src/lib/sync.svelte.ts` の `deriveKeys`）:
  - `token = base64url(SHA-256("NEONMARK-AUTH-v1\n" || rawKey))`（43 文字）
  - `groupId = base64url(SHA-256(token))`（43 文字）
  - 暗号鍵 = `SHA-256("NEONMARK-ENC-v1\n" || rawKey)` を生鍵とした AES-GCM 256
- グループ API は `Authorization: Bearer <token>` を要求する。サーバーは `SHA-256(token)` が URL の `groupId` と一致するか（定数時間比較）を確認する。
- 不一致・存在しないグループは 404、ヘッダー欠落やトークン長不足は 401。
- 例外は `POST .../enroll` のみで、グループトークンの代わりに招待の `proof` で認証する。

### オリジン検査（`/api/*`）

- `Origin` ヘッダーがあり、リクエスト URL のオリジンと異なる場合は 403。
- `Sec-Fetch-Site` ヘッダーがあり、`same-origin` / `none` 以外の場合は 403。
- ブラウザ以外（`curl` 等）でヘッダーが欠落している場合は、上記だけでは拒否されない（Bearer token による認証は別途必要）。

### パス

- `/api/sync/:groupId` の `groupId` は `[A-Za-z0-9_-]{16,64}`。
- `/api/sync/:groupId/(push|pull|invite|enroll)`。
- 未知の `/api/*` は 404。

## 2. 同期 API

### `POST /api/sync/:groupId/push`

リクエスト:

```json
{ "payload": "<base64url(AES-GCM(iv || ciphertext))>" }
```

- `payload` は `[A-Za-z0-9_-]+`、長さ 1〜1,500,000 文字。リクエスト本文は 1,700,000 文字以内。
- サーバーは 60,000 文字ごとにチャンク分割して保存し、すべて書き終えてから `seq` を進める。
- グループあたりの上限は 100,000 更新。到達時は 507 `sync_full`。
- 成功: `200 { "seq": <number> }`

### `GET /api/sync/:groupId/pull?since=<cursor>&wait=1`

- `since`: 0 以上の整数（`^\d{1,9}$`）、省略時 0。
- `wait=1` の場合、返す更新がなく `since >= seq` なら最大 20 秒待機し、push があれば即座に返る。
- 1 回の応答は最大 100 更新かつ合計 1,500,000 文字（先頭の1件が上限を超える場合はその1件のみ）。
- 成功: `200 { "updates": [{ "seq": <number>, "payload": "<string>" }, ...], "seq": <number> }`

### `DELETE /api/sync/:groupId`

- グループトークンで認証。そのグループの暗号化ログ・招待をすべて削除する。
- 成功: `204`（本文なし）

### 招待 API（すべてグループトークンで認証）

#### `POST /api/sync/:groupId/invite`

```json
{ "inviteId": "16〜64文字のbase64url", "verifier": "43文字のbase64url", "wrappedKey": "40〜512文字のbase64url", "ttlSeconds": 60 }
```

- `ttlSeconds` は 30〜86,400 の整数。
- グループごとに有効な招待は 1 件のみ。再発行すると以前の招待は置き換わる。
- 成功: `200 { "expiresAt": <epoch ms>, "ttlSeconds": <number> }`

#### `GET /api/sync/:groupId/invite?inviteId=<id>`

- 成功: `200 { "active": true, "expiresAt": <ms>, "attemptsRemaining": <0-5> }`
- 期限切れ: `200 { "active": false, "reason": "expired" }`（招待は削除）
- 不一致: `200 { "active": false, "reason": "replaced" }`、未作成: `{ "active": false, "reason": "none" }`

### `POST /api/sync/:groupId/enroll`（グループトークン不要）

```json
{ "inviteId": "<id>", "proof": "<43文字のbase64url>" }
```

- 成功: `200 { "wrappedKey": "<string>" }`。消費前に招待を削除する一度きり。
- 失敗: `403 { "error": "invalid_code", "attemptsRemaining": <n> }`。5 回失敗で `429 { "error": "invite_locked" }` かつ招待削除。
- 期限切れ: `410 { "error": "invite_expired" }`、無効・消費済み・ID 不一致: `404 { "error": "invite_invalid" }`。
- 入力不正: `400 { "error": "invalid_request" }`、本文過大: `413 { "error": "payload_too_large" }`。

### 招待ペイロードの生成（クライアント側）

`src/lib/invite.ts` を参照。

- `inviteSecret`: 32 バイト乱数（base64url 43 文字）
- `otp`: 6 桁の数字
- `proof = base64url(SHA-256("NEONMARK-INVITE-PROOF-v1\n" + inviteSecret + "\n" + otp))`
- `verifier = base64url(SHA-256(proof))`
- `wrappedKey` の暗号鍵は `SHA-256("NEONMARK-INVITE-KEY-v1\n" + inviteSecret + "\n" + otp)`
- `wrappedKey` は AES-GCM（IV 12バイト先頭、AAD は `groupId`）で同期キーを暗号化したもの
- 招待リンク: `https://<origin>/#invite=<groupId>.<inviteId>.<inviteSecret>`（フラグメントはサーバーへ送信されない）

### エラーコード一覧（同期 API）

| HTTP | error | 意味 |
| --- | --- | --- |
| 400 | `invalid_json` / `invalid_payload` / `invalid_since` / `invalid_invite` / `invalid_invite_id` / `invalid_request` | 入力不正 |
| 401 | `unauthorized` | Authorization ヘッダー欠落・長さ不正 |
| 403 | `forbidden` | オリジン検査違反 |
| 403 | `invalid_code` | 招待 proof 不一致（残り回数付き） |
| 404 | `not_found` / `invite_invalid` | ルート・グループ・招待が無効 |
| 405 | `method_not_allowed` | メソッド不正（`Allow` ヘッダー付き） |
| 410 | `invite_expired` | 招待期限切れ |
| 413 | `payload_too_large` | 本文サイズ上限超過 |
| 429 | `invite_locked` | 招待の失敗回数上限 |
| 500 | `sync_error` / `internal_error` | サーバー内部エラー |
| 503 | `sync_not_configured` | `SYNC` バインディング未設定 |
| 507 | `sync_full` | グループの更新数上限（100,000） |

## 3. 短縮URL API（独自ドメイン限定・既定無効）

`shortener.config.js` で `enabled: true` かつ `customDomain` がリクエストホストと完全一致する場合のみ動作（`*.workers.dev` では無効）。無効時は 404。

- 同一オリジン検査: `Origin === url.origin` または `Sec-Fetch-Site: same-origin` の少なくとも一方が必要。両方欠落や不一致は 403。
- `POST /{instance_id}/s`（本文 `{ "url": "https://..." }`、最大 5,000 文字、http(s) のみ・資格情報付き URL 不可）
  - 成功: `200 { "short": "/{instance_id}/s/{code}", "deleteToken": "<48桁hex>" }`
  - 削除トークンは 24 バイト乱数。KV には SHA-256 ハッシュのみ保存する。
- `GET /{instance_id}/s/{code}`: 302 で目的地へリダイレクト（`Referrer-Policy: no-referrer` 等）。無効・不在は 404。
- `DELETE /{instance_id}/s/{code}`: リクエストヘッダー `X-Delete-Token: <deleteToken>` が一致したときだけ削除。トークン欠落・不一致・不在でも 204 を返す（コード存在のオラクル防止）。

## 4. ディープリンク（フラグメント）

フラグメントはサーバーへ送信されず、クライアント側で処理後に履歴から消去されます。

| 用途 | 形式 |
| --- | --- |
| 追加フォームへ事前入力 | `#add?url=<url>&title=<title>&tags=<tags>&target=bookmark\|reading&hidden=1&expires=<minutes>` |
| 拡張機能によるバックグラウンド保存 | `#save?url=<url>&title=<title>&tags=<tags>&target=bookmark\|reading&hidden=1&expires=<minutes>` |
| 招待リンク | `#invite=<groupId>.<inviteId>.<inviteSecret>` |
| 旧同期リンク | `#sync=...`（無効。新しい招待の発行を案内） |
| 拡張のタグ取得 | `#tags`（アプリが `document.documentElement.dataset.tags` に JSON 配列を設定） |

- `url` が空で `text` に http(s) URL が含まれる場合は、その URL と残りのテキストをタイトルとして使う。
- `expires` は分単位（`expiry.ts` の選択肢。0 または数値以外は期限なし）。
- `#save?` の結果は `document.documentElement.dataset.saveResult` に `ok` / `error` が設定される。

## 5. その他のエンドポイント

- `GET /healthz`（standalone サーバーのみ）: `200 text/plain` で `ok`。
- `/share-target`（POST, `multipart/form-data`）: Service Worker が端末内で処理し `/` の `#add?...` へ 303 リダイレクト（サーバー不要）。
