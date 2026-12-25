# ストア画像生成

掲載画像は共通キット vitrina（`webstore/vitrina/`。Kagayoi.Support の `clients/chrome-extension/store-assets` の逐語コピーで改変しない）が `webstore/store-assets.json` と `webstore/store-assets.steps.mjs` から生成する（`bun --bun run generate-screenshots` = `bun vitrina/vitrina.mjs generate`、検証は `bun webstore/vitrina/vitrina.mjs verify`）。Chrome for Testing が無ければインストール済みの Chrome を自動で使う。`PUPPETEER_EXECUTABLE_PATH` を指定すればそれが優先される。

**Chrome を起動するスクリプトを足すときはシード必須**: puppeteer.launch・chrome-launcher・Chrome の直接起動は、起動前に user-data-dir の `Local State` へ `{"password_manager":{"os_password_blank":false,"os_password_last_changed":"9223372036854775000"}}` を書く。Windows の Chromium は新規プロファイルごとに空パスワードで LogonUser を呼び（`password_manager_util_win.cc` の `CheckBlankPasswordWithPrefs`）、ログオン失敗（Security 4625）として数えられるため、並列・連続起動で Windows アカウントがロックされる（2026-11-15 実害）。キットの `webstore/vitrina/lib/capture.mjs` の `seedChromeProfile()` を使い、userDataDir 未指定の起動は作らない（`webstore/vitrina/` は逐語コピーで対策済み）。

`webstore/` の画像生成依存はルートから隔離し、ローカルの `webstore/package.json`・`bun.lock`・`bunfig.toml` と `node_modules/` は Git 管理しない。既存のローカル設定は `packageManager: bun@1.5.0`、`trustedDependencies: ["puppeteer"]`、`[install] minimumReleaseAge = 86400` を保つ。`cd webstore` 後に `bun run deps` と `bun --bun run generate-screenshots` を実行する。既存 lock の初回移行は `bun install --lockfile-only` を使い、依存版を維持する。別の Chrome/Edge を使うときだけ `PUPPETEER_EXECUTABLE_PATH` へ絶対パスを渡す（指定が最優先）。

## 新規cloneの準備

新規cloneでは隔離用設定は付属しない。"webstore/package.json" を private なBun 1.5.0パッケージとして作成し、puppeteer 25.19.0 を固定、trustedDependenciesはpuppeteerだけ、scripts.depsは "bun ../scripts/Install-Dependencies.mjs"、scripts["deps:resolve"]は "bun install" とする。scripts.generate-screenshotsは "bun vitrina/vitrina.mjs generate" にする。bunfig.tomlは最低24時間待機と [run] bun=true を指定する。初回だけ "bun run --cwd webstore deps:resolve" でlockを生成し、その後は "bun run --cwd webstore deps" で固定復元する。これらはローカル専用で強制Git追加しない。
