# BABEL NEST

[日本語](README.md) | [English](README.en.md)

**気になったページを、そっと置いておく場所。**  
ブックマークと「あとで読む」をひとつにまとめた、軽くて静かなアプリです。

![BABEL NEST の画面](docs/screenshots/desktop-light.png)

BABEL NEST は、ブラウザのタブを開きっぱなしにせず、あとで読みたいページをすっきり保管するためのアプリです。スマホでもパソコンでも同じリストを使えて、ネットがつながらない場所でも開けます。同期される内容は端末の中で暗号化されてから送られるので、サーバー側でも中身は読めません。

**[BABEL NEST を開く](https://neonmark.0146828345034550217931361949287.workers.dev)**  
ブラウザですぐ使えます。ホーム画面やデスクトップに追加すれば、アプリのように起動できます。

## BABEL NEST がうれしいところ

### 気になったページを、迷わず置ける

- URL を貼って「保存」を押すだけ。タイトルやタグはあとから足せます
- ブックマークとリーディングリストを、同じ画面・同じ操作で扱えます
- タグでまとめる、検索する、並べ替える。一覧とカード表示を切り替えられます
- 読み終えたページは「完了」に。今読むものと読み終えたものが自然に分かれます

### スマホでもパソコンでも、同じリスト

- 片方の端末で追加すれば、もう片方にも自動で届きます
- 新しい端末は、使い捨ての招待リンク（または QR コード）と 6 桁の番号だけで追加できます
- 電波の届かない場所での変更も端末に貯めておき、つながったら自動で反映されます
- ホーム画面やデスクトップにインストールして、普通のアプリのように使えます

<img src="docs/screenshots/mobile-dark.png" alt="スマホでの表示（ダークテーマ）" width="330" />

### 見られたくないものは、隠せる

- 非表示にしたページは、いつもの一覧にも検索にも統計にも出てきません
- 非表示のページは、パスワードやパスキーでロックできます
- 「1 時間後」「7 日後」など、期限を決めて自動で消すこともできます

### なくさない、引っ越せる

- すべてのデータをファイルに書き出して、手元に保存できます
- 書き出すときは、パスワード付きの暗号化も選べます
- ブラウザに元から入っているブックマークを読み込んだり、逆に書き出したりできます

### いつもの場所から、すぐ追加できる

- Chrome / Edge / Firefox の拡張機能から、今見ているページをそのまま保存
- Android なら、共有メニューから「BABEL NEST」を選ぶだけ
- 共有ボタンで URL を送ったり、QR コードを見せたり、QR を画像として保存したりできます

### 自分好みの見た目で、気持ちよく使える

- ライト / ダーク / 完全な黒、そして端末の設定に合わせるモード
- アクセントカラーは、プリセットまたはカラーピッカーから選べます
- 表示言語は日本語と English を切り替えられます

![設定画面](docs/screenshots/settings.png)

## 使ってみる

1. [BABEL NEST](https://neonmark.0146828345034550217931361949287.workers.dev) を開く
2. URL を貼って「保存」。タイトルやタグを付けたいときは「詳細設定」を開く
3. 「リーディング」タブで「あとで読む」ページを管理し、読み終えたら「完了」を押す
4. 端末を増やしたいときは、同期パネルから招待リンクまたは QR コードを発行する
5. 気に入ったら、ブラウザのメニューからホーム画面やデスクトップに追加する

## 安心して使うために

- 同期される内容は端末の中で暗号化されてから送られます。サーバー側でも中身は読めません
- 同期キーやパスワードは端末の中だけに保存されます
- 解析ツール、広告、外部フォント、トラッカーは使っていません
- 非表示やパスワードロックはアプリの中での仕組みで、端末そのものを暗号化するものではありません

詳しい仕組みや注意点は [SECURITY.md](SECURITY.md) と [docs/TECHNICAL.md](docs/TECHNICAL.md) にまとめています。

## ダウンロード

- **ブラウザ拡張（Chrome / Edge）**: [`releases/babel-nest-extension-1.7.0.zip`](releases/babel-nest-extension-1.7.0.zip)
- **ブラウザ拡張（Firefox 140+）**: [`releases/babel-nest-extension-firefox-1.7.0.zip`](releases/babel-nest-extension-firefox-1.7.0.zip)
- **Android クライアント**: [`releases/babel-nest-client-2.5.0.apk`](releases/babel-nest-client-2.5.0.apk)
- アプリの設定画面からもダウンロードできます
- iOS向けの拡張クライアントは非対応です。PWAとしてホーム画面に追加して利用できます

### 拡張機能の入れ方

**Chrome / Edge**

1. `chrome://extensions`（Edge は `edge://extensions`）を開く
2. 開発者モードをオンにする
3. 「パッケージ化されていない拡張機能を読み込む」から `extension/` を選ぶ

**Firefox 140+**

1. `about:debugging#/runtime/this-firefox` を開く
2. 「一時的なアドオンを読み込む」から `extension-firefox/manifest.json` を選ぶ

どちらの拡張も、ポップアップ下部の「接続先設定」から日本語 / English を切り替えられます。

## 開発者向け

```bash
npm install
npm run build:web
npm run cf:dev       # Cloudflare Workers 相当をローカル起動（http://127.0.0.1:8788）
npm run start        # standalone Node サーバー（Node 22、SQLite）
npm run test:core
npm run test:worker
npm run test:server
npm run test:extensions
npm run test:e2e      # 64 checks（バンドル予算チェック込み）
npm run release:check
```

Cloudflare を使わずに Docker や Node サーバーで動かす手順は [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) にまとめています。

- [docs/TECHNICAL.md](docs/TECHNICAL.md) — 技術詳細（旧 README）
- [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) — 自己ホスト（Cloudflare / Docker / Node）
- [docs/API.md](docs/API.md) — 同期 API・短縮URL・ディープリンク仕様
- [docs/EXTENSIONS.md](docs/EXTENSIONS.md) — 拡張機能の権限とデータの扱い
- [SECURITY.md](SECURITY.md) — セキュリティと脆弱性報告
- [CHANGELOG.md](CHANGELOG.md) / [RELEASE_NOTES.md](RELEASE_NOTES.md) — 変更履歴とリリース情報
- [themes/README.md](themes/README.md) — アーカイブしたテーマのデザイン資産
- [extension/README.md](extension/README.md) / [extension-firefox/README.md](extension-firefox/README.md) — 拡張機能

## 作成とライセンス

このプロジェクト（ソースコード、UI、テスト、ドキュメント、テーマ保管庫）は、**opencode go** のモデル **`deepseek v4.1.flash 1214`** によって作成・実装されました。

MIT ライセンスです。詳しくは [LICENSE](LICENSE) と [NOTICE](NOTICE) を参照してください。
