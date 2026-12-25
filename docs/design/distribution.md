# 配布設計

設計の全体像は [DESIGN.md](../../DESIGN.md) を参照してください。

ChromeとFirefoxはソースとバージョンを共有し、background宣言を成果物生成時に分け、Firefox用では `minimum_chrome_version` も取り除きます。Chrome用ZIPは正本`manifest.json`の`service_worker`を保持し、Firefox用ZIPは生成スクリプトが同じファイルを`scripts`配列へ変換します。これによりChrome MV3へ `background.scripts` を渡さず、手編集するmanifestの重複も持ちません。

公開時は最初にストア認証を渡さないpackageジョブで2つのZIPを生成し、同じartifact内でCWS / AMOジョブへ渡します。両提出ジョブは共通のpackageジョブだけに依存し、互いには依存しません。CWSはChrome用ZIPを公式APIへ直接アップロードし、AMOはFirefox用ZIPを展開してネイティブarchive builderでXPIと同bytesのreceiptを作り、`scripts/Publish-Amo.ps1`で提出します。この依存関係により、一方のストア障害が他方の提出を止めません。

CWSはAPI V2を使用します。認証・publisher IDの設定手順は [公開・配信の規約](../agents/release-process.md) に記載します。`scripts/Publish-Cws.ps1` は既存引数とHTTP fixture注入を受ける入口とし、ZIP・SHA-256・HTTP・状態判定は既存pwshの.NET上で読み込む `scripts/CwsPublisher.cs` が担います。C#ソースのSHA-256で型の名前空間を分け、同じpwshでの再読込と異版の共存を保ちます。`fetchStatus` のitem identity・revision・versionで重複を判定し、新規送信は検証済みsnapshotの同期upload成功・ID・版が一致した場合だけ審査へ提出します。非同期uploadはAPI V2でdraft版を要求と結び付けられないため停止し、通信結果不明時はストア状態を確認するまで再送しません。listingは引き続きDashboardで管理します。AMOのmetadata生成にはBun、提出にはPowerShellを使います。

AMOの掲載メタデータは `webstore/*.txt`、スクリプト内の公開メタデータ、`package.json` から `scripts/New-AmoMetadata.mjs` が生成します。説明（description）は版の提出では送らず、Edictora の `amo push` だけが更新します（Edictora は本文をエスケープして送るため、CIがそのまま送ると同じ本文でも表示の書式が入れ替わります）。初回登録手順は [公開・配信の規約](../agents/release-process.md) を参照してください。認証した非公開listed版も全ページ確認し、重複や不明な応答は停止します。最終XPIのSHA-256・GUID・版をPowerShellのHTTP publisherで検証し、同じsnapshotを送信します。listed提出の受付応答まで確認し、人手レビューの承認は待ちません。
