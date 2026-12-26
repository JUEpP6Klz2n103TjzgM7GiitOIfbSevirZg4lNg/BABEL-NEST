# BABEL NEST Extension for Firefox

Firefox向けの BABEL NEST 保存拡張（Manifest V3、Firefox 140+）です。Chrome / Edge版と同じポップアップUI・保存処理（`#save?` バックグラウンド保存）を使います。

## 言語

ポップアップ下部の「接続先設定」から **日本語 / English** を切り替えられます（Firefoxの拡張ストレージに保存されます）。

## 一時的に読み込む（開発・お試し）

1. Firefox で `about:debugging#/runtime/this-firefox` を開く
2. 「一時的なアドオンを読み込む」を押す
3. この `extension-firefox/` フォルダの `manifest.json` を選択する

Firefoxを再起動すると一時アドオンは解除されるため、その都度読み込んでください。

## 恒久的に使う場合

Firefoxの通常版では、Mozilla Add-ons（AMO）で署名されたアドオン以外は恒久的にインストールできません。

- AMO で配布する場合は `web-ext` などで署名・公開してください
- 開発者向けに自己配布する場合は Firefox Developer Edition / Nightly で署名検証を無効化するか、AMOの未公開（unlisted）署名を利用してください

## 権限

- `activeTab`: ポップアップを開いたときだけ現在のタブの URL・タイトルを取得
- `storage`: 接続先 URL と既存タグのキャッシュ
- `scripting`: バックグラウンドの BABEL NEST タブで保存結果・タグ一覧を読み取る
- `host_permissions`: 既定の BABEL NEST（workers.dev）のみ
- `optional_host_permissions`: 独自ドメインを設定した場合に、保存時だけアクセス許可を要求

## 接続先

既定の接続先は `https://neonmark.0146828345034550217931361949287.workers.dev` です。独自ドメインで運用している場合のみ、ポップアップ下部の「接続先設定」で変更してください。
