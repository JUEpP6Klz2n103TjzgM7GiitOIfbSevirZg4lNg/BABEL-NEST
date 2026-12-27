# 拡張機能の権限とデータの取り扱い

Chrome / Edge 版（`extension/`）と Firefox 140+ 版（`extension-firefox/`）は同じポップアップ UI・保存処理を使います。両者の違いは API 名（`chrome.*` / `browser.*`）と権限要求の呼び出し方です。

## 権限一覧

| 権限 | 要求タイミング | 用途 |
| --- | --- | --- |
| `activeTab` | インストール時（宣言） | ポップアップを開いたときだけ、現在のタブの URL とタイトルを取得するため |
| `storage` | インストール時（宣言） | 接続先 URL・言語設定・既存タグのキャッシュ（`knownTags` と取得時刻）を拡張ストレージに保存するため |
| `scripting` | インストール時（宣言） | バックグラウンドで開いた BABEL NEST タブから、保存結果（`data-save-result`）と既存タグ一覧（`data-tags`）を読み取るため |
| `host_permissions`（既定の BABEL NEST オリジンのみ） | インストール時（宣言） | 既定の接続先 `https://neonmark.0146828345034550217931361949287.workers.dev/*` で、非表示タブによる保存とタグ取得を行うため |
| `optional_host_permissions`（`https://*/*`, `http://*/*`） | 独自ドメインを「接続先設定」で保存するときだけ | 自己ホストなど任意の BABEL NEST オリジンへアクセスするため。インストール時には付与されず、`permissions.request()` をユーザー操作（保存ボタン）から直接呼んで許可を求める |

- Firefox は `permissions.request()` をユーザー操作から直接呼ぶ必要があるため、設定保存時に要求します。
- `optional_host_permissions` は将来の接続先を選べるように広めに宣言していますが、実際にアクセスするのは「接続先設定」で保存したオリジンのみです。

## 拡張が扱うデータ

- **拡張ストレージに保存するもの**: `appUrl`（接続先 URL）、`language`（`ja` / `en`）、`knownTags` と `tagsAt`（既存タグのキャッシュ）
- **保存時にタブへ渡すもの**: `#save?` フラグメントの URL・タイトル・タグ・保存先・非表示フラグ・自動消去期限。フラグメントはサーバーへ送信されず、アプリ側で処理後に URL から消去されます
- **読み取るもの**: 自分で非表示タブとして開いた BABEL NEST ページの `document.documentElement.dataset` にある `saveResult` / `tags` のみ
- **送信しないもの**: 閲覧履歴、現在のタブ以外の URL、ページ本文、認証情報
- **既定の接続先**: `https://neonmark.0146828345034550217931361949287.workers.dev`（「接続先設定」で変更可能）

Firefox 版は AMO 向けに `browser_specific_settings.gecko.data_collection_permissions.required = ["none"]` を宣言しています。

## なぜ `scripting` が必要か

拡張は保存のたびに BABEL NEST のページを**非表示のタブ**で開き、`#save?` を処理させます。保存完了の確認と既存タグの取得は、そのタブの `document.documentElement` にアプリが設定したデータセットを読むことで行うため `scripting` を使います。ページ本文の読み取りや、任意のサイトへのスクリプト注入は行いません。

## リリース物について

ソースから拡張を再パッケージする場合:

- Chrome / Edge: `extension/` フォルダをそのまま「パッケージ化されていない拡張機能」として読み込む、または ZIP 化
- Firefox: `extension-firefox/` を `about:debugging` の一時アドオンとして読み込む、または AMO の署名を受ける（恒久インストールには署名が必要）

リリース済み ZIP と SHA-256 は [`RELEASE_NOTES.md`](../RELEASE_NOTES.md) に記載しています。
