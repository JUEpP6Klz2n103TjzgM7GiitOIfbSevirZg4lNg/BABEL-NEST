# Security Policy

## 脆弱性の報告

セキュリティ上の問題を見つけた場合は、**公開 Issue に書き込まないでください**。攻撃手順、同期キー、バックアップ、実際のブックマーク内容などを含めないようお願いします。

非公開の報告は、GitHub のプライベート脆弱性報告（Security Advisories）からお願いします。

- 報告フォーム: https://github.com/JUEpP6Klz2n103TjzgM7GiitOIfbSevirZg4lNg/BABEL-NEST/security/advisories/new
- リポジトリの **Security** タブ → **Report a vulnerability** からも開けます

リポジトリ設定で Private vulnerability reporting が無効になっている場合は、上記 GitHub アカウント（`JUEpP6Klz2n103TjzgM7GiitOIfbSevirZg4lNg`）のプロフィールに記載の連絡先まで、非公開でご連絡ください。

報告に含めていただけると助かる情報:

- 影響する配布物とバージョン（PWA / Worker / Chrome・Edge 拡張 / Firefox 拡張 / Android クライアント）
- 再現手順と、攻撃者が前提として持っている情報（同期キー、招待リンク、端末へのアクセスなど）
- 想定される影響範囲

初回の応答はベストエフォートで数日以内を目安にしています（個人運用のため対応時間を保証するものではありません）。修正が確認できるまで、詳細の公開はお控えください。

## 対象範囲

- 公開中の PWA と Cloudflare Worker（`worker/`）
- ブラウザ拡張（`extension/` / `extension-firefox/`）
- Android クライアント（`extension-client/`）
- 最新のリリースと `main` ブランチ

開発環境や自己ホスト環境固有の設定ミス、既知の制約として文書化している事項は原則として対象外です。ただし、文書化された制約を回避できる実装上の問題は報告対象です。

## このアプリのセキュリティモデル（概要）

- 同期データは端末で E2EE（AES-GCM）されてから Cloudflare Durable Object に保存されます。サーバーはブックマーク・リーディングの内容を復号できません。
- 同期キー・バックアップのパスワード・プライバシーパスワードは端末内にのみ保存されます。リポジトリや配布物に秘密鍵・署名鍵・認証情報を含めないでください。
- 非表示設定やパスワード／パスキーロックはアプリ UI 上の保護であり、端末内の IndexedDB やサーバー上の暗号文ログを追加で暗号化するものではありません。
- Android リリース署名鍵（`.jks` / `.properties`）と Cloudflare API トークンはリポジトリ外で管理します。

詳細な脅威モデル、既知の制約、検証内容は [docs/TECHNICAL.md](docs/TECHNICAL.md) の「セキュリティ / プライバシー」「既知の制約・注意点」を参照してください。
