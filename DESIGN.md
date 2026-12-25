# いろいろMDコピー 設計

この文書は、現在のコードと設定に基づくシステム設計の正本です。利用方法は [README.md](README.md)、作業規約と検証手順は [AGENTS.md](AGENTS.md) を参照してください。

## 目的とシステム境界

「いろいろMDコピー」は、利用者が開いているWebページから次の情報を抽出し、MarkdownまたはVTTとしてローカルへ保存・コピーするChrome / Firefox Manifest V3拡張です。

- GitHub、Azure DevOps、AWS CodeCommitのPR本文とレビューコメント
- SharePoint Stream上のTeams会議トランスクリプト
- Microsoft Teamsのチャット・チャネル履歴

抽出結果はファイルまたはクリップボードへ出力し、外部の保存基盤は持ちません。Kagayoi Supportへの問い合わせだけは独立した利用者操作であり、フォームの入力内容、製品ID・アプリ版・ブラウザ言語などの付随情報を `support.kagayoi.com` へ送信します。PR、トランスクリプト、チャット本文は問い合わせ経路へ渡しません。

## 主要コンポーネント

| コンポーネント | 責務と境界 |
| --- | --- |
| `manifest.json` | 対応サイト、権限、静的content script、Chromeのservice workerを宣言する正本。 |
| `src/popup/` | 全詳細ページ操作の起点。サイト状態と利用可能な操作を表示し、フォーカスが必要なクリップボード書き込みを行う。 |
| `src/content_script.js` | ページ側の調停役。SPA遷移を検知し、`rfmd:status` / `rfmd:extract` / `rfmd:navigate` を処理する。 |
| `src/ui/button_injector.js` | popup向け状態取得・抽出実行と、GitHub / DevOpsのPR一覧行ボタンを提供する。 |
| `src/lib/` | サイト判定、HTML→Markdown変換、ダウンロード、タイムアウト・再試行付きfetchを共有する。 |
| `src/extractors/` | サイト固有のDOM・HTML・API差異を吸収し、MarkdownまたはVTTへ正規化する。 |
| `src/service_worker.js` | 対象タブのナビゲーションを監視し、カスタムドメインDevOpsとCodeCommitの必要時だけ動的注入する。 |
| `src/inject/` | main worldでHistory APIとSharePointのfetchを観測し、isolated worldへ最小限のイベントを渡す。 |
| `src/shared/` | `@kagayoi/support-extension` から同期したJS/CSSの配布時コピーとして、popup内の問い合わせフォームとフッターを提供する。抽出機能とはデータを共有しない。 |
| `scripts/create-firefox-manifest.mjs` | Chrome正本からFirefoxの`background.scripts`形式へmanifestを決定的に変換する。 |
| `zip.ps1` / `zip.sh` | Chrome用`ReviewForMD.zip`とFirefox用`ReviewForMD-firefox.zip`を生成する。 |
| `.github/workflows/publish.yml` | 版タグ`vx.y.z`のpushを契機に検証・梱包し、CWSとAMOを独立ジョブで提出する。 |

## 実行モデルとデータフロー

popupがcontent scriptへ状態取得と抽出を依頼し、サイト固有Extractorの結果をファイルかクリップボードへ出力します。PR一覧は行ボタンから背景取得し、Teamsは収集の進捗と出力をページ内オーバーレイで完結させます。詳細は [実行モデルとデータフロー](docs/design/data-flow.md) を参照してください。

## サイト別の取得戦略

| 対象 | 採用方式 | 理由とトレードオフ |
| --- | --- | --- |
| GitHub | ライブDOMと同一オリジンHTML fetchを統合 | 折りたたみ・遅延表示コメントを補える一方、GitHub DOM構造への追随が必要。 |
| Azure DevOps | REST API優先 → DOMで補完 → Items / FileDiffsで差分補完 | 遅延DOMでも完全性を高められる一方、URL解析と複数API呼び出しが必要。 |
| AWS CodeCommit | 詳細ページのDOMのみ | SigV4秘密鍵を拡張へ持ち込まない代わりに、Cloudscape DOMセレクタの保守が必要。 |
| SharePoint | 埋め込みID → fetchフック → SharePoint API | 初期HTML差異に耐える一方、認証済み同一オリジン通信が必要。 |
| Teams | DOM自動スクロール | 非公開内部APIへ依存しない代わりに、仮想スクロールとDOM変更への追随が必要。 |

## 主な不変条件

- 抽出の開始URLと世代を非同期処理の後に照合し、切替前のページの内容やキャッシュを混ぜません。
- 取得の失敗・上限で欠けた可能性がある出力は、完全なものとして扱わず警告や部分履歴の理由を付けます。
- 差分の対応が曖昧な場合は、別スレッドのコードを付けるより欠落を選びます。
- PR、トランスクリプト、チャット本文は問い合わせ経路へ渡しません。

## サイト判定とSPA遷移

サイトごとのcontent scriptがホスト・パス・DOMで判定し、複数の経路でSPA遷移を検知して再初期化します。動的注入は既知DevOpsとCodeCommitのフォールバックに限ります。詳細は [サイト判定とSPA遷移](docs/design/site-detection.md) を参照してください。

## 差分とMarkdownの整合性

GitHubはライブDOMと取得HTML、DevOpsはREST APIとDOMを統合し、コメントIDか複合キーで重複を除きます。詳細は [差分とMarkdownの整合性](docs/design/markdown-integrity.md) を参照してください。

## 多言語化

UIは9言語で、生成Markdownのラベルは日本語のままです。詳細は [多言語化](docs/design/localization.md) を参照してください。

## 配布設計

ChromeとFirefoxはソースと版を共有し、ストア認証を持たない梱包ジョブの成果物を独立した2つの提出ジョブが使います。詳細は [配布設計](docs/design/distribution.md) を参照してください。
