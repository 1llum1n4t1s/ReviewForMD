# AGENTS.md

このリポジトリの作業規約、必須コマンド、検証手順を扱う。利用方法は [README.md](README.md)、構造・責務・データフロー・設計判断は [DESIGN.md](DESIGN.md) を正本とする。構造や責務を変更するときは、実装と同じ変更内で設計書も更新する。

「いろいろMDコピー」はVanilla JSのChrome / Firefox Manifest V3拡張。UIは9言語（`_locales` と `ui-localizer.js`）、コメントと生成Markdownのラベルは日本語を使う。

## Commands

**Dependencies / shared support UI:** `bun run deps` で依存を復元する。`src/shared/` は `@kagayoi/support-extension` から配布物へ同梱する追跡済みコピーなので、同パッケージの更新後とパッケージ作成前に `bun --bun run sync:support` を実行し、JSとCSSを一式で同期する。共通部品の実装変更はパッケージ側を正本とし、このリポジトリのコピーへ直接加えない。

**Package:** `bun --bun run zip` (OS 自動判定なし＝Unix側)、または直接 `.\zip.ps1` (Windows) / `./zip.sh` (Linux/macOS) → Chrome用`ReviewForMD.zip`とFirefox用`ReviewForMD-firefox.zip`を生成。Windowsからnpm経由で実行したい場合は`bun --bun run zip:win`。

製品固有の自動テストは無いが、構文検証（`bun build --no-bundle`）・AMO metadata テスト・R2 転送のオフライン検証・共通部品の同期確認・ZIP 作成を `.github/workflows/dependency-validation.yml` が main への push と全 PR で実行する。配信CI（`.github/workflows/publish.yml`）も `package` job で ZIP 作成前に同じ検証を行い、失敗したら公開しない。実機読み込みは [README.md](README.md#インストール) を参照する。

**構文サニティチェック（テスト代替）:** 自動テスト・専用リンタが無いため、JS を変更したら `bun build --no-bundle <file> --outdir <temporary-directory>` で構文確認するのが慣習（壊れた構文は実機まで気づけない）。例: `bun build --no-bundle src/extractors/teams_extractor.js --outdir <temporary-directory>`。manifest は `Get-Content manifest.json -Raw | ConvertFrom-Json` で JSON 妥当性を確認できる。

Firefox manifest生成だけを確認する場合は `bun --bun run manifest:firefox` を使う（出力: `build-firefox/manifest.json`）。梱包スクリプトは固定依存の復元とSupport一致検査を実行する。共通部品更新後の同期は事前に行う。Windows梱包は `temp-build/package` だけを作成・清掃し、`temp-build` 配下の他の成果物には触れない。

変更した機能は実機で保存・コピーまで確認する。抽出・非同期処理の変更では、抽出中のSPA遷移、通信失敗と再試行、一覧ボタンの連打、Teamsの部分保存・中止・0件を該当経路で確認し、再現手順と出力を検証結果として残す。

## 全作業に共通する制約

- content scriptはES modulesではなくIIFEのグローバルを読み込み順で共有する。静的・動的注入とも `site_detector` → `markdown_builder` → `clipboard` → `fetch_utils` → サイト固有Extractor → `button_injector` → `content_script` の順を保つ。
- 動的内容は `createElement` / `textContent` / `replaceChildren` で構築し、`innerHTML` へ代入しない（AMOの静的検査で警告になる）。
- リモートJavaScriptとFirefox非対応のoffscreen APIは使わない。
- `src/shared/` は同期コピーなので直接編集しない。問い合わせ経路へPR・VTT・チャットの抽出データを渡さない。
- ログには `[ReviewForMD]` を付ける。
- Chromeを起動するスクリプトは、空パスワード検査によるWindowsアカウントのロックを防ぐためプロファイルのシードが必要（[ストア画像生成](docs/agents/store-images.md)）。

## 作業別の詳細

- content script、Extractor、サイト判定、popup、service worker、出力形式を変える前に [実装の制約](docs/agents/code-constraints.md) を読む。
- 版タグ、公開workflow、ストア提出スクリプト、CI成果物を扱う前に [公開・配信の規約](docs/agents/release-process.md) を読む。
- 掲載文やCWS / AMOの掲載情報を扱う前に [ストア掲載情報](docs/agents/store-listing.md) を読む。
- 掲載画像の生成、`webstore/` の準備、Chromeを起動するスクリプトの追加の前に [ストア画像生成](docs/agents/store-images.md) を読む。

## Bun依存の脆弱性検出

依存の固定復元は `bun run deps` を使う。lock欠落・破損を拒否し、`[run] bun=true` 経由で依存のpostinstallまでBunで実行する。Node.jsがあるPCでも通常の `bun install` を直接使う経路へ戻さない。

依存更新は通常のDependabot PRで受け、Dependency validationで検証する。ローカルの `bun audit` でlock全体を監査できる。CIと差分の条件を満たした更新は `.github/workflows/dependabot-auto-merge.yml` がマージし、保留されたPRは手動で確認する。依存の自動修正は行わない。
