# 実装の制約

## 読み込み・サイト判定

- IIFEで公開APIをグローバルへ公開し、非公開関数は `_` を接頭辞にする。新しい共有グローバルには `Rfmd` を付け、ブラウザ組み込み名との衝突を避ける。
- 静的・動的注入とも、`site_detector` → `markdown_builder` → `clipboard` → `fetch_utils` → サイト固有Extractor → `button_injector` → `content_script` の依存順を維持する。
- Chrome用 `manifest.json` は `background.service_worker` のみを宣言する。Firefox用は `scripts/create-firefox-manifest.mjs` で生成し、正本へ `background.scripts` を併記しない。既存のgecko ID、最低対応版128.0、データ収集権限宣言を維持する。background処理はFirefoxのscriptsでも動作するよう、背景コンテキストでwindow/documentやSW専用APIへ依存させない（executeScriptでページへ渡す関数は除く）。
- service workerの動的注入はカスタムドメインDevOpsとCodeCommitのフォールバックに限定する。`extractorFileForUrl` でExtractorを1本だけ選び、GitHub・SharePoint・Teamsは静的注入に委ねる。
- `verifyAzureDevOpsInTab` は `src/service_worker.js` を正として変更し、`src/popup/popup.js` へ同じ変更を転記する。シグナル1つで許可する判定を厳しくする前に、オンプレDevOpsへの影響を確認する。検出との閾値の違いは [サイト判定とSPA遷移](../design/site-detection.md) を参照する。
- TeamsとCodeCommitのサイト固有セレクタは各Extractorの `SELECTORS` で保守する。Teams検出は `TeamsExtractor.hasChatDom()` へ委譲し、別のセレクタ体系を増やさない。CodeCommit本文・コメントは実PRのDOMに基づいて調整する。

## 抽出・出力

- PR詳細とVTTの非同期処理では開始URLを照合し、保存・コピー直前にはアクション世代も照合する。SharePointのID・キャッシュ更新もURLと世代が一致する処理だけに許可する。
- GitHubのHTML取得は `_normalizePrConversationUrl` を通す。`_fetchHiddenConversations` のpagination削除対象はform自体に限定し、既存スレッドが同居する親DIVを削除しない。
- DevOps API URLは `_parseDevOpsUrl` から組み立て、クエリ値には `encodeURIComponent` を使う（`encodeURI` は `&`、`?`、`#`、`+` を保護しない）。差分照合の一意性・メモリ境界は [差分とMarkdownの整合性](../design/markdown-integrity.md) を維持する。
- レスポンス本文を読む共有fetchは `RfmdFetch.withText` / `withJson` を使い、本文消費まで30秒の中止制御を維持する。
- SharePointのDrive ID / File IDは同じURL由来の完全な組だけを使う。ページに結び付けた候補を維持し、SPA切替後に旧ページ候補や初期scriptを再利用しない。現在ページのfetchイベントがnavigation通知より先に来ても、その候補を捨てない。
- VTT取得は `_isSharePointOrigin` のHTTPS・SharePointガードと `credentials: 'include'` を維持する。`omit` への変更前には [SharePointトランスクリプト](../design/data-flow.md#sharepointトランスクリプト) の認証上の理由を確認する。ID未取得・通信・権限エラーを利用可否キャッシュへ固定しない。
- レビュースレッドの重複除去ではサイトのコメントIDを優先し、IDが無ければ投稿者・ファイル・本文・日時・対象行の複合キーを使い、同じ親の別ソースにある返信を統合する。リスト・表の変換は専用走査だけで行い、DOM深度上限を引き継ぐ。
- Teamsは再入ガード、中止・破棄、会話切替時のreset、時間・件数・反復上限を維持する。月判定と遡り停止には `time[datetime]` 由来の信頼できる時刻だけを使い、送信者・時刻の補完を期間フィルタより先に行う。
- Teams収集開始の `{ok, started}` と収集完了を区別する。完了時0件は成功・空ファイル扱いにせず、生0件と期間フィルタ後0件を `rawCount` で区別する。部分履歴の理由を画面とMarkdownに残す。
- Markdownのラベルは `本文`、`レビューコメント`、`コメント N`、`投稿者`、`日時`、`ファイル`、`対象行`、`修正案`、`↩ 返信` を使う。

## DOM・ログ・共通UI

- 動的内容は `createElement` / `textContent` / `replaceChildren` で構築し、`innerHTML` 代入を使わない（AMOの静的検査で警告になる）。SVGはDOMParserとimportNodeを使う。リモートJavaScriptやFirefox非対応のoffscreen APIを導入しない。
- DOM識別と二重注入防止には `data-rfmd` 属性と既存の `__rfmd_initialized` / `__rfmd_nav_hooked__` を使う。
- 一覧ボタンの成否は可視テキスト・アクセシブル名・ `role="status"` 領域に反映する。テーマ対応は一覧ボタンの `src/ui/styles.css` とpopupの `popup.html` で行う。
- ログには `[ReviewForMD]` を付け、content script起動時のバージョン・hostログを維持する。SAS付きURL等は `_redactUrl` でorigin+pathnameへ縮約する。拡張更新で発生する `Extension context invalidated` は黙って処理する。
- `src/shared/` は配布時コピーへ直接実装変更せず、Supportパッケージ側を変更してJS/CSSを一式同期する。問い合わせ経路へPR・VTT・チャットの抽出データを渡さない。
