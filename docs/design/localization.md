# 多言語化

設計の全体像は [DESIGN.md](../../DESIGN.md) を参照してください。

UIは `en ja zh_CN zh_TW ko es fr de pt_BR` の9言語に対応し、`default_locale` は `en` です。拡張名と説明は `__MSG_appName__` / `__MSG_appDescription__` で、全manifest（Firefox用を含む）が同じ参照を使います。文言は `_locales/<言語>/messages.json` が正本で、キー集合と順序は全言語で `en` に揃えます。

共通モジュール `src/shared/ui-localizer.js`（Kagayoi共通の正本を逐語コピー。直接編集しない）が `chrome.i18n.getMessage` を差し替え、popupの言語切替（`#uiLanguage`、`chrome.storage.local` に保存）を実行時に反映します。popupは `data-i18n` / `data-i18n-attr` と `Localizer.t` を使い、content scriptは各配列の先頭に読み込んで `Localizer.ready` 後に一覧ボタンを作り、`Localizer.onChange` で作り直します。service workerは `importScripts`、Firefoxは `background.scripts` の先頭で同じファイルを読み、onInstalledで `ensureFresh()` を呼びます。選択言語の保存に `storage` 権限を使います。

生成するMarkdownの見出し・ラベル（`本文`、`投稿者` など）とページ照合用の文字列は翻訳対象外で、`l10n.config.json` の `ignore` と `l10n-ignore` コメントで理由を残します。ただしTeams収集の部分履歴の注記（`_collectionNote`）は、画面表示と同じ文言をMarkdownにも入れるため、UI言語で出力されます。梱包（`zip.sh`・`zip.ps1`）は `_locales/` と `src/shared/ui-localizer.js` を必ず含め、検証は `bun <Kagayoi.Support>/clients/chrome-extension/l10n/verify-l10n.mjs --repo <このリポジトリ> --archive <zip>` で行います。
