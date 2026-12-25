# 実行モデルとデータフロー

設計の全体像は [DESIGN.md](../../DESIGN.md) を参照してください。

## 詳細ページ

1. popupがcontent scriptへ `rfmd:status` を送り、`SiteDetector` と各Extractorの利用可否判定を取得する。
2. 利用者操作で `rfmd:extract { kind, mode, monthsAgo }` を送る。
3. `ButtonInjector.runAction()` がサイト固有Extractorを呼ぶ。
4. PR・VTTのダウンロードはcontent script側で実行し、コピーは文字列をpopupへ返して `navigator.clipboard` へ書く。Teamsは開始結果 `{ok, started}` だけを即返し、収集完了と出力はページ内オーバーレイが担う。

`kind` は `pr`（GitHub / DevOps / CodeCommit）、`vtt`（SharePoint）、`teams-md`（Teams）です。状態応答は `{siteType, pageType, available, title, reason}`、PR・VTTの操作応答は保存時 `{ok}`、コピー時 `{ok, text}`、失敗時 `{ok:false, error}` を返します。

PR詳細の各Extractorは開始時のURLを保持し、通信・会話展開・タブ切替の待機後に照合して、別PRのDOMを混ぜません。CodeCommitは抽出中に自分でタブを切り替えてURLが変わるため、完全一致でなくorigin・リポジトリ・PR番号で照合し（`isSamePage`）、タブ名とhashを無視して、regionは両方にあり値が違うときだけ別ページとします。アクション実行側も同じ照合を使い、開始URLとcleanupで進める世代を保存し、完了時に一致する場合だけ保存またはコピー用文字列を返します。

## PR一覧ページ

content scriptがGitHub / DevOpsの各行へ小型ボタンを注入し、対象PRのHTMLまたはAPIを背景取得してMarkdownを直接保存します。GitHubのHTML取得は、現在ページや一覧リンクが `/files`、`/commits`、`/checks` 等のサブタブでも本文と会話を欠落させないよう、常に `/{owner}/{repo}/pull/{id}` のConversation URLへ正規化します。行が使い回されて別のPRに変わることがあるため、対象のURLは注入時でなくクリック時に行のリンクから読みます。CodeCommitはクライアントレンダリングSPAのため、一覧取得を行わず詳細ページだけを対象にします。

一覧ボタンの成否は可視テキスト・アクセシブル名へ反映し、独立した `role="status"` 領域でも通知します。

## SharePointトランスクリプト

初期文書ではscriptから同じAPI URLに含まれるDrive ID / File IDの組を抽出します。main worldのfetchフックは文字列・URL・Request入力から完全なID組と発生時のページURLを通知し、content scriptは現在ページの候補だけを信頼度順にAPIで検証します。SPA切替後は残存する初期scriptを使いません。確定したIDからトランスクリプトURLを得てVTTを取得します。取得URLは `temporaryDownloadUrl` の末尾を `/streamContent?is=1&applymediaedits=false` へ正規化し、クエリを上書きするため、元のSAS認証情報は残りません。認証Cookieが必要なため `credentials: 'include'` を使い、送信先はHTTPSの `*.sharepoint.com` に限定します。`omit` では401になった実績があり、Cookieはドメインスコープで送信されます。

利用可否判定とVTT取得は開始URLと世代を通信後に照合してからID・キャッシュを更新し、結果を返します。URL変更とresetで世代を進め、同じURLのreset前の処理も破棄します。ID未取得と通信・権限エラーはキャッシュせず、次の操作で再評価します。候補にトランスクリプトが見つからず404以外の失敗が1件でもあれば失敗とし、「無し」は成功して空の候補があり、残りが404の場合だけです。解決中に候補が追加・昇格されて未発見なら最大3回やり直し、候補が変わった解決の結果はキャッシュしません。

## Teamsチャット

仮想スクロールで画面外要素が破棄されるため、最新位置から上方向へ段階スクロールし、各viewportのメッセージをID単位で蓄積します。移動幅は `max(200, clientHeight * 0.8)` とし、上端で古いメッセージの追加を待ちます。高さが増えない状態が3回続けば取得可能な履歴の先頭と判断します。mid（数値ID）、timestampの優先で時系列整列し、どちらも無い行は収集順で隣の行のキーを整列だけに使い、同値は収集順に並べます。その後、欠けた送信者と `time[datetime]` 由来の信頼できる時刻を直前の値から前方補完し、選択した開始月の月初 `sinceMs` から現在までへ絞ります。title由来の粗い日時は月判定・遡り停止に使わず、判定時刻が補完できないメッセージは残します。過去月の翌月初による上限は設けません。履歴が指定期間より短い場合は、取得可能な履歴の先頭で収集を正常終了し、取得できた分を保存します。進捗、部分保存、中止、会話切替時の破棄はページ内オーバーレイで完結します。

収集結果は終了理由を保持します。時間・件数・反復上限、スクロール領域未検出、収集中のスクロール領域の消失・非表示、「ここまでで保存」は、取得済みデータを保存しつつ画面とMarkdownに部分履歴と理由を明記し、利用者が確認できるよう完了パネルを自動で閉じません。期間下限または取得可能な履歴の先頭への到達は通常完了です。ファイル名はチャット名と保存日のローカル日付から `チャット名_yyyyMMdd.md` とします。コピーは完了パネルのボタンを利用者が押して実行するため、popupのフォーカスや寿命に依存しません。0件の場合は保存せず、生収集0件と期間フィルタ後0件を区別したエラーを表示します。

## お問い合わせ

popupの共通Web Componentが、メール確認コードによる認証後に問い合わせをKagayoi Supportへ送信します。認証済みセッションのアクセストークン、メールアドレス、有効期限は、フォームで認証した場合だけ拡張機能の `localStorage` に保存します（共通フッターが `storage="local"` を指定します）。入力中の下書きは、確認コードとアクセストークンを除いて `chrome.storage.session` に一時保存します。

問い合わせUIの実装正本は `@kagayoi/support-extension` パッケージです。拡張機能のMV3配布物がリモートJavaScriptへ依存しないよう、JSとCSSを同じパッケージ版の配布時コピーとして `src/shared/` へ同期し、ZIPへ同梱します。同期コマンドは [AGENTS.md](../../AGENTS.md#commands) を参照してください。
