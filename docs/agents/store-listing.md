# ストア掲載情報

CWS ID は `CWS_EXTENSION_ID` 環境変数で指定できる（ローカルに `.cws-id` があれば利用可）。

AMO の掲載情報の更新は公開依頼時のみ、Edictora の `amo` で行う（手順は vava Skill の Firefox AMO 節）。対象と正本は `%APPDATA%\Edictora\config.json` の `amoAddons` にある `iroiro-md-copy` の設定で、公開前に `edictora_amo_diff`（`edictora amo diff --item 'iroiro-md-copy'`）で差分を確認する。`push` は下書きがなく即公開されうる。

掲載文の正本は `webstore/store-listing.firefox.{ja,en}.txt`。`■` 見出しと末尾の `=== END ===` は抽出範囲の目印なので形を変えない。AMO のプライバシーポリシーは、日本語が `docs/privacy-policy.md` の全文、英語が `webstore/privacy-policy.firefox.en.txt`（要約と `docs/privacy-policy-en.md` へのリンク）。英語の全文は AMO が HTTP 406 で拒否するため送らない。要約の内容が実装やポリシーと食い違う変更をしたときは、このファイルも直す。スクリーンショットはこの設定の対象外で、AMO Developer Hub から手動でアップロードする。公開workflowは版の提出で説明を送らないので、説明の変更は Edictora の `amo push` でだけ反映される。
