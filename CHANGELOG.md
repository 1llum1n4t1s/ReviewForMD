# 変更履歴

Git のバージョン記録・コミット差分と既存の変更履歴をもとに、確認できた版ごとの変更点をまとめています。「Git 記録日」は公開日ではありません。番号の欠番だけから未確認のリリースは補っていません。

## 未リリース

## [1.0.56] — Git 記録日: 2026-12-26

1.0.55 は配信処理の途中で止まり、公開していません。その変更はすべてこの版に含みます。

- GitHub の新しい画面で、PR 一覧に保存ボタンが表示されない問題と、一覧からの保存に失敗する問題を修正しました。
- GitHub の解決済みスレッド、Copilot のレビューコメント、「変更の提案」、動画・音声のリンクを保存内容に含めるようにしました。取得できなかった部分がある場合は、その旨を記載します。
- GitHub の添付画像・動画のリンクが、保存から数分で開けなくなる問題を修正しました。
- Azure DevOps の差分の基点と短い形式の URL の扱いを修正し、一部の取得に失敗しても取得できた分を保存できるようにしました。
- SharePoint・Teams・AWS CodeCommit で、ページやタブを切り替えたときに正しく保存できないことがある問題を修正しました。
- Teams の収集が途中で止まったとき、理由を表示し、それまでの分を保存できるようにしました。
- 一時的な通信エラーを自動で再試行するようにしました。
- Markdown 変換の崩れ、ポップアップの通知、各言語の文言を改善しました。
- お問い合わせフォームの入力中の内容を一時保存し、ポップアップを閉じて開き直しても続きから入力できるようにしました。確認コードの入力待ちからも再開できます（ブラウザーの終了や拡張機能の再読み込みで消えます）。
- お問い合わせの送信時に、ブラウザー・OS・CPU アーキテクチャなどの環境情報を添付し、内容をフォームに表示するようにしました。Firefox では許可した場合だけ添付します。
- お問い合わせダイアログで、内側で押して外側で離したときに閉じてしまう問題を修正しました。
- ポップアップの評価ボタンから星の表示を外しました。

## [1.0.54] — Git 記録日: 2026-11-16

- 表示言語を日本語のほか、英語・簡体字中国語・繁体字中国語・韓国語・スペイン語・フランス語・ドイツ語・ポルトガル語（ブラジル）の9言語に対応（ブラウザの表示言語に合わせて切り替わり、拡張機能内でも切り替え可能）
- アイコンをガラス調の新しいデザインに変更
- ストア掲載の説明文と画像を9言語分用意

## [1.0.53] — 2026-10-01

- Teams チャットを指定した開始月から現在まで収集し、指定期間より履歴が短い場合も取得できる分を保存できるようにしました。
- Teams の保存名を「チャット名_yyyyMMdd.md」に統一し、収集上限に達した場合は途中までの保存であることを表示するようにしました。
- PR や会議録画の切り替え中に、切り替え前の内容が保存される問題を修正しました。会議字幕の一時的な取得失敗も再試行できるようにしました。
- PR コメントの重複統合で返信が欠落する問題と、Azure DevOps で別の対象行のコードが混ざる問題を修正しました。
- 深く入れ子になった一覧の Markdown 変換と、大量の Azure DevOps レビューの取得を改善しました。
- PR 一覧の保存結果を読み上げへ通知するようにしました。

## [1.0.52] — Git 記録日: 2026-08-30

- ChromeとFirefoxの配布物・権限申告を同期
- Teams会話切替とGitHub一覧抽出の修正を収録
- Teams会話切替とGitHub一覧抽出を堅牢化する
- ChromeとFirefoxの配布物と問い合わせUIを整備する

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/f2a3f36269f9df64bffcb2e134df93fc63ac8175) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/921317c7a4a10fe33cd3745342e8b59cd8c74080...f2a3f36269f9df64bffcb2e134df93fc63ac8175)。

## [1.0.51] — Git 記録日: 2026-08-28

- プライバシーと設計文書を更新する
- 抽出処理と公開ワークフローを堅牢化する
- web-extを10.6.0へ更新
- プライバシーポリシーにお問い合わせフォームの取り扱いを追記
- 設定画面に Kagayoi Support のお問い合わせフォームを追加

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/921317c7a4a10fe33cd3745342e8b59cd8c74080) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/277af5a6abce17344ebda74eab11308ab9c859c9...921317c7a4a10fe33cd3745342e8b59cd8c74080)。

## [1.0.50] — Git 記録日: 2026-08-09

- DevOps Items API のクエリ組み立て(encodeURIComponent化)と SharePoint VTT の欠落URL処理を修正
- npm run zip:win を pwsh 実行に変更
- DevOps Items API のクエリ組み立てと SharePoint VTT の欠落URL処理を修正
- ランディングページを追加
- CWS の access_token がログへ平文出力される問題を塞ぐ

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/277af5a6abce17344ebda74eab11308ab9c859c9) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/798b00ad749493aa35e601e1d7fe4aaa1e8edad5...277af5a6abce17344ebda74eab11308ab9c859c9)。

## [1.0.49] — Git 記録日: 2026-06-22

- Teams 収集の範囲選択を「過去N日」からカレンダー月に変更

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/798b00ad749493aa35e601e1d7fe4aaa1e8edad5) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/73379e1a8ed7a27c56e9b01644615f3c433935c2...798b00ad749493aa35e601e1d7fe4aaa1e8edad5)。

## [1.0.48] — Git 記録日: 2026-06-22

- Teams チャット収集を中断可能にし期間制限を追加

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/73379e1a8ed7a27c56e9b01644615f3c433935c2) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/553e890624bba2b419a65a0cd85f89f5684715dc...73379e1a8ed7a27c56e9b01644615f3c433935c2)。

## [1.0.47] — Git 記録日: 2026-06-05

- 添付 ZIP 機能を削除し、ポップアップを刷新。
- SharePoint の認証エラー表示、Teams の収集上限・進捗、通信失敗時の資源解放を改善。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/553e890624bba2b419a65a0cd85f89f5684715dc) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/974351f176c917a0e98fd9663a43db4b27eae356...553e890624bba2b419a65a0cd85f89f5684715dc)。

## [1.0.46] — Git 記録日: 2026-06-04

- AWS CodeCommit 対応・Teams チャットエクスポート・popup 集約 (#9)

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/974351f176c917a0e98fd9663a43db4b27eae356) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/aeaf6d41d32d6154ebb1ce89bad622a9c001568c...974351f176c917a0e98fd9663a43db4b27eae356)。

## [1.0.45] — Git 記録日: 2026-04-20

- SharePoint VTT ダウンロードの 401 エラー修正

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/aeaf6d41d32d6154ebb1ce89bad622a9c001568c) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/3c4dc7fa64d77f3ce156bb9723f9b86237e74d11...aeaf6d41d32d6154ebb1ce89bad622a9c001568c)。

## [1.0.44] — Git 記録日: 2026-04-19

- SharePoint の動画切り替え時の停止と Azure DevOps のページ遷移競合を修正。
- VTT 取得時の Cookie、メッセージ送信元、Markdown のリンクとファイル名を安全に扱うよう改善。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/3c4dc7fa64d77f3ce156bb9723f9b86237e74d11) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/f3d62fb19dd6902e8dff9e88e0d99037f780564c...3c4dc7fa64d77f3ce156bb9723f9b86237e74d11)。

## [1.0.43] — Git 記録日: 2026-04-18

- Codex adversarial review 指摘 + メタファイル整備 (#8)

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/f3d62fb19dd6902e8dff9e88e0d99037f780564c) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/07644cab00ff8006e46ec80e15c0dd7a1934ecf9...f3d62fb19dd6902e8dff9e88e0d99037f780564c)。

## [1.0.42] — Git 記録日: 2026-04-18

- Chrome Web Store への自動公開ワークフローを追加

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/07644cab00ff8006e46ec80e15c0dd7a1934ecf9) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/c1ea6412d8a43f656c4af25f8b5b036174604020...07644cab00ff8006e46ec80e15c0dd7a1934ecf9)。

## [1.0.41] — Git 記録日: 2026-04-17

- SharePoint Stream (Teams 会議録画) のトランスクリプト VTT ダウンロード機能を追加
- turbo-frameレスポンスがフルHTMLの場合にマッチするフレームIDの 中身だけを取り出すよう修正（重複スレッド防止）
- shields.ioバッジをフィルタ対象から除外（ユーザー配置のCI/ カバレッジバッジが消える問題）
- hidden conversation取得失敗時のcatchにconsole.warn追加

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/c1ea6412d8a43f656c4af25f8b5b036174604020) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/4925ae03291bbca4355eb5b5f1a93defbfee612a...c1ea6412d8a43f656c4af25f8b5b036174604020)。

## [1.0.40] — Git 記録日: 2026-03-13

- webstore/node_modules等を.gitignoreに追加

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/4925ae03291bbca4355eb5b5f1a93defbfee612a) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/da52f362a02c42574b856bd145abeb32d5499510...4925ae03291bbca4355eb5b5f1a93defbfee612a)。

## [1.0.36] — Git 記録日: 2026-03-13

- MDダウンロード機能・PR一覧対応・webstoreアセット刷新

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/da52f362a02c42574b856bd145abeb32d5499510) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/57eb8b4ae06c5fe403bffa6523c7baec4edff5f5...da52f362a02c42574b856bd145abeb32d5499510)。

## [1.0.32] — Git 記録日: 2026-03-11

- DevOps URLのpullRequest大文字小文字問題を修正、バージョン1.0.32に更新

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/57eb8b4ae06c5fe403bffa6523c7baec4edff5f5) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/ccd5abd1d73ac16725687eab3930e248283a1bf9...57eb8b4ae06c5fe403bffa6523c7baec4edff5f5)。

## [1.0.30] — Git 記録日: 2026-03-09

- クリップボード処理の名前を変更し、ブラウザ組み込みオブジェクトとの衝突を修正。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/ccd5abd1d73ac16725687eab3930e248283a1bf9) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/a3d274ee62cd5d169c7df8468294c93b5723dee1...ccd5abd1d73ac16725687eab3930e248283a1bf9)。

## [1.0.28] — Git 記録日: 2026-03-06

- スクリプトが再注入された場合の定義の重複エラーを防止。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/a3d274ee62cd5d169c7df8468294c93b5723dee1) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/588cdcf05f07ba72d534a3dc429637553f3979f2...a3d274ee62cd5d169c7df8468294c93b5723dee1)。

## [1.0.24] — Git 記録日: 2026-03-06

- Azure DevOps のレビューでファイルパス・行範囲・削除行の抽出を改善し、重複 API 呼び出しを削減。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/588cdcf05f07ba72d534a3dc429637553f3979f2) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/b9492076c91efeee6ef65bf4d7cd955c4b55b985...588cdcf05f07ba72d534a3dc429637553f3979f2)。

## [1.0.22] — Git 記録日: 2026-02-25

- DevOpsの不具合修正

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/b9492076c91efeee6ef65bf4d7cd955c4b55b985) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/c644df406f053dd9596646c065a133d9ed86e130...b9492076c91efeee6ef65bf4d7cd955c4b55b985)。

## [1.0.20] — Git 記録日: 2026-02-25

- ページ遷移時に古いコピーボタンと監視を解除し、PR 一覧での誤検出と PR 詳細への遷移時の読み込み漏れを修正。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/c644df406f053dd9596646c065a133d9ed86e130) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/8650e2969599d6c415be836891fa30d838785c3f...c644df406f053dd9596646c065a133d9ed86e130)。

## [1.0.16] — Git 記録日: 2026-02-20

- DevOpsの不具合修正

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/8650e2969599d6c415be836891fa30d838785c3f) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/556573a8e4d960ef9c791841f26ce3c4dc54f100...8650e2969599d6c415be836891fa30d838785c3f)。

## [1.0.12] — Git 記録日: 2026-02-19

- Azure DevOps の Items API から対象コミットのファイルを取得し、画面にないレビュー対象行のコードを補完。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/556573a8e4d960ef9c791841f26ce3c4dc54f100) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/9ec6e6b16f045c4808e15b1a1fda5b7d4ea71ea7...556573a8e4d960ef9c791841f26ce3c4dc54f100)。

## [1.0.8] — Git 記録日: 2026-02-19

- 拡張の再読み込み・ページ遷移後の例外、コメントの二重取得、不正な API 応答への処理を改善。
- Markdown のリンク・画像・リスト・表の変換を強化し、危険な URL や装飾バッジの混入を抑制。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/9ec6e6b16f045c4808e15b1a1fda5b7d4ea71ea7) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/e0dca1a1ce4cef306e6f5c2e659c79aff8d9c1d6...9ec6e6b16f045c4808e15b1a1fda5b7d4ea71ea7)。

## [1.0.4] — Git 記録日: 2026-02-18

- バージョンを 1.0.4 に更新
- コード最適化・バグ修正・アクセシビリティ改善 (20件)

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/e0dca1a1ce4cef306e6f5c2e659c79aff8d9c1d6) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/7400471eab32adc6df0cf1028ad77921e14b763f...e0dca1a1ce4cef306e6f5c2e659c79aff8d9c1d6)。

## [1.0.1] — Git 記録日: 2026-02-18

- GitHub と Azure DevOps のレビュースレッドを親コメントと返信ごとにまとめてコピー可能に変更。
- 対象ファイル・行番号・差分コードの抽出と、コピーボタンの配置を改善。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/7400471eab32adc6df0cf1028ad77921e14b763f) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/611405b4ce37b3e66a0d94fee16e88cef2d7c13f...7400471eab32adc6df0cf1028ad77921e14b763f)。

## [1.0.0] — Git 記録日: 2026-02-18

- プルリクエストのタイトル・本文・レビューコメントを Markdown へコピーする拡張へ変更。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/611405b4ce37b3e66a0d94fee16e88cef2d7c13f) / [変更差分](https://github.com/1llum1n4t1s/ReviewForMD/compare/ecc29710a6140ccedc536f6e2e7fdc6e02079ef5...611405b4ce37b3e66a0d94fee16e88cef2d7c13f)。

## [0.1.0] — Git 記録日: 2026-01-17

- 前身の Web Loading Assist の履歴。削除済みアイコンへの参照を整理。

出典: [版の記録](https://github.com/1llum1n4t1s/ReviewForMD/commit/ecc29710a6140ccedc536f6e2e7fdc6e02079ef5)。
