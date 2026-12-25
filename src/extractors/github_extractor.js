/**
 * GitHub プルリクエスト データ抽出モジュール
 */
var GitHubExtractor = GitHubExtractor || (() => {
  /**
   * DOMParser 由来の URL に対して同一オリジンかどうかを判定する。
   * turbo-frame[src] や pagination form[action] に外部オリジンが混入した際に、
   * credentials 付き fetch が cookie を外部送信しないよう必ず事前検証する。
   * DOMParser は location.href を base として使わないため baseUrl 引数で明示的に渡す形式。
   * （devops_extractor.js は単引数で location.origin と直接比較・
   *   sharepoint_extractor.js は *.sharepoint.com ホワイトリスト形式の _isSharePointOrigin）
   * @param {string} url
   * @param {string} baseUrl
   */
  function _isSameOrigin(url, baseUrl) {
    try {
      const target = new URL(url, baseUrl);
      const base = new URL(baseUrl, location.href);
      return target.origin === base.origin;
    } catch {
      return false;
    }
  }

  /**
   * GitHub PR のサブタブ URL を Conversation ページの URL に正規化する。
   * @param {string} prUrl
   * @param {string} baseUrl
   * @returns {string}
   */
  function _normalizePrConversationUrl(prUrl, baseUrl) {
    const url = new URL(prUrl, baseUrl);
    const match = url.pathname.match(/^(\/[^/]+\/[^/]+\/pull\/\d+)(?:\/|$)/);
    if (!match) {
      throw new Error(Localizer.t('errorGithubUrlInvalid', [String(prUrl)], 'Invalid GitHub PR URL format: $1'));
    }
    url.pathname = match[1];
    url.search = '';
    url.hash = '';
    return url.href;
  }

  /** ログ出力用に URL を origin + pathname へ縮約する（クエリのトークンを残さない）。 */
  function _redactUrl(url, baseUrl) {
    try {
      const u = new URL(url, baseUrl);
      return u.origin + u.pathname;
    } catch {
      return '(invalid URL)';
    }
  }

  /**
   * PR タイトルを取得する
   * @param {Document|Element} [root=document] - 検索対象のルート要素
   * @returns {string}
   */
  function getTitle(root) {
    const r = root || document;

    // セレクタ候補を順に試行
    const selectors = [
      'h1[class*="PageHeader-Title"] span.markdown-title',
      '[data-testid="pull-request-title"]',
      '[data-testid="issue-title"]',
      'h1 bdi.markdown-title',
      '.gh-header-title .js-issue-title',
      // React 版の見出し（クラス名の末尾はビルドごとに変わる）
      'h1 [class*="markdownTitle"]',
    ];
    for (const sel of selectors) {
      const el = r.querySelector(sel);
      const text = el ? el.textContent.trim() : '';
      if (text) return text;
    }

    // 最終フォールバック: h1 からタイトルテキストだけを取得
    const h1 = r.querySelector('.gh-header-title');
    if (h1) {
      const text = h1.textContent.trim();
      const cleaned = text.replace(/\s*#\d+\s*$/, '').trim();
      if (cleaned) return cleaned;
    }

    // PR ページの document.title から取得。題名自体に " by " が入ることがあるため後ろ側の区切りで切る。
    const prTitle = (r.title || '').match(/^(.+) by \S+ · Pull Request #\d+/);
    if (prTitle) return prTitle[1].trim();

    // それ以外の document.title から取得（ライブ DOM のみ）
    if (!root || root === document) {
      const pageTitle = document.title;
      const ptMatch = pageTitle.match(/^(.+?)\s+by\s+/) ||
                      pageTitle.match(/^(.+?)\s*·/);
      if (ptMatch) {
        const extracted = ptMatch[1].trim();
        if (extracted) return extracted;
      }
    }

    return '';
  }

  /**
   * PR 番号を取得する
   * @returns {string}
   */
  function getPRNumber() {
    const match = location.pathname.match(/\/pull\/(\d+)/);
    return match ? `#${match[1]}` : '';
  }

  /**
   * PR 本文を取得する
   * @param {Document|Element} [root=document] - 検索対象のルート要素
   * @returns {string}
   */
  function getBody(root) {
    const r = root || document;
    // 旧 UI: 専用の PR 本文コンテナ
    const legacyBodyEl =
      r.querySelector('.js-issue-body .markdown-body') ||
      r.querySelector('.react-issue-body .markdown-body') ||
      r.querySelector('[data-testid="issue-body"] .markdown-body');
    if (legacyBodyEl) return MarkdownBuilder.htmlToMarkdown(legacyBodyEl);

    // 新 UI (2025〜): PR 本文は id="pullrequest-*" のコメント内にある
    const prBodyComment = r.querySelector('[id^="pullrequest-"]');
    if (prBodyComment) {
      const mdBody =
        prBodyComment.querySelector('.js-comment-body .markdown-body') ||
        prBodyComment.querySelector('.comment-body .markdown-body') ||
        prBodyComment.querySelector('.markdown-body');
      if (mdBody) return MarkdownBuilder.htmlToMarkdown(mdBody);
    }

    return '';
  }

  /**
   * PR 本文の投稿者・日時を含むコメント情報を取得する
   * @param {Document} [root=document]
   * @returns {{ author?: string, timestamp?: string }}
   */
  function _getBodyMeta(root) {
    const r = root || document;
    const container =
      r.querySelector('[id^="pullrequest-"]') ||
      r.querySelector('.js-issue-body')?.closest('.timeline-comment');
    // _parseCommentContainer は本文が空の場合 null を返すため、空オブジェクトへ退避する
    return (container ? _parseCommentContainer(container) : null) || {};
  }

  /**
   * 全レビューコメントをスレッド単位で取得する
   * タイムラインコメントは1件=1スレッド、レビュースレッドは返信をまとめて1スレッド
   * @returns {Array<Array<{author:string, body:string, filePath?:string, timestamp?:string}>>}
   */
  function getComments() {
    const threads = [];

    // ── Conversation タブのタイムラインコメント（各コメントを1件のスレッドとして格納）──
    const timelineComments = [];
    _extractTimelineComments(timelineComments);
    timelineComments.forEach((c) => threads.push([c]));

    // ── レビュースレッド（インラインコメント）をスレッド単位で取得 ──
    _extractReviewThreadsGrouped(threads);

    // 重複除去（スレッド単位）
    return MarkdownBuilder.deduplicateThreads(threads);
  }

  /**
   * タイムラインコメント（一般コメント）を抽出
   * @param {Array} out - コメントの出力先配列
   * @param {Document|Element} [root=document] - 検索対象のルート要素
   */
  function _extractTimelineComments(out, root) {
    const r = root || document;
    const containers = r.querySelectorAll(
      '.timeline-comment, .react-issue-comment'
    );

    containers.forEach((container) => {
      // PR 本文コメントはスキップ（「## 本文」セクションで別途出力される）
      if (_isPRBodyComment(container)) return;

      const comment = _parseCommentContainer(container);
      if (comment && comment.body) {
        out.push(comment);
      }
    });
  }

  /**
   * レビュースレッド（コード上のインラインコメント）をスレッド単位で抽出
   * 各 DOM スレッドコンテナ内のコメントを1つの配列にまとめ、out に追加する
   * @param {Array<Array>} out - スレッドの配列（各要素はコメントの配列）
   * @param {Document|Element} [root=document] - 検索対象のルート要素
   * @returns {boolean} 1件も読めなかったスレッドや、読めない自動コメントがあれば true
   */
  function _extractReviewThreadsGrouped(out, root) {
    const r = root || document;
    let unread = false;
    const threadEls = r.querySelectorAll(
      '.js-resolvable-timeline-thread-container'
    );

    threadEls.forEach((threadEl) => {
      // ファイルパスを取得
      const filePathEl =
        threadEl.querySelector('.file-header [data-path]') ||
        threadEl.querySelector('.file-header .file-info a');
      const filePath = filePathEl
        ? filePathEl.getAttribute('data-path') || filePathEl.textContent.trim()
        : '';

      // スレッド内の各コメントをグループ化
      const threadComments = [];
      const commentEls = threadEl.querySelectorAll(
        `.review-comment, .timeline-comment, ${AUTOMATED_COMMENT}`
      );
      commentEls.forEach((el) => {
        const automated = el.matches(AUTOMATED_COMMENT);
        // React が描画した中身を二重に数えない
        if (!automated && el.closest(AUTOMATED_COMMENT)) return;
        const comment = automated ? _parseAutomatedComment(el, threadEl) : _parseCommentContainer(el);
        if (comment) {
          // _parseCommentContainer でファイルパスが取れなかった場合、スレッドレベルのパスで補完
          if (!comment.filePath && filePath) {
            comment.filePath = filePath;
          }
          threadComments.push(comment);
        } else if (automated) {
          unread = true;
        }
      });

      // コメントが1件以上あるスレッドのみ追加
      if (threadComments.length > 0) {
        out.push(threadComments);
      } else {
        unread = true;
      }
    });
    return unread;
  }

  /** Copilot などの自動レビューコメント。HTML には本文が無く、React 用の埋め込み JSON だけが届く。 */
  const AUTOMATED_COMMENT = 'react-partial[partial-name="automated-review-comment"]';

  /**
   * 自動レビューコメントを埋め込み JSON から読む
   * @param {Element} el - AUTOMATED_COMMENT に一致する要素
   * @param {Element} thread - 親のスレッドコンテナ
   * @returns {object|null} _parseCommentContainer と同じ形
   */
  function _parseAutomatedComment(el, thread) {
    try {
      const data = JSON.parse(
        el.querySelector('script[data-target="react-partial.embeddedData"]').textContent
      ).props.comment;
      const automated = data.automatedComment || {};
      const parts = [];
      if (automated.title) {
        const strong = document.createElement('strong');
        strong.textContent = automated.title;
        parts.push(MarkdownBuilder.htmlToMarkdown(strong));
      }
      const html = data.bodyHTML || automated.message || '';
      if (html) parts.push(MarkdownBuilder.htmlToMarkdown(new DOMParser().parseFromString(html, 'text/html').body));

      for (const entry of automated.suggestion?.diffEntries || []) {
        const lines = (entry.diffLines || []).map(({ type, text }) => {
          if (type === 'HUNK') return text || '';
          return (type === 'ADDITION' ? '+' : type === 'DELETION' ? '-' : ' ') + (text || '');
        });
        parts.push(MarkdownBuilder.formatSuggestion(lines, entry.path).trim());
      }

      const body = parts.filter(Boolean).join('\n\n');
      if (!body) return null;
      const result = {
        author: data.author?.login || '(unknown)',
        body,
        timestamp: data.publishedAt || data.createdAt || '',
        diffContext: _extractDiffContext(thread),
      };
      const filePath = thread.children[0]?.querySelector('a[href*="#diff-"]')?.textContent.trim();
      if (filePath) result.filePath = filePath;
      if (data.databaseId) result.sourceId = `r${data.databaseId}`;
      return result;
    } catch (e) {
      // JSON の形が変わっても保存全体は止めず、呼び出し元で警告を付ける
      console.warn('[ReviewForMD] 自動レビューコメントを読めませんでした:', e);
      return null;
    }
  }

  /**
   * コメントコンテナから情報を抽出する
   * @returns {{ author: string, body: string, filePath?: string, timestamp?: string, diffContext?: object }|null}
   */
  function _parseCommentContainer(container) {
    // 著者: 取得できない場合は "(unknown)" をフォールバックとして使用
    const authorEl =
      container.querySelector('.author') ||
      container.querySelector('[data-testid="author-link"]') ||
      container.querySelector('a[data-hovercard-type="user"]');
    const author = (authorEl ? authorEl.textContent.trim() : '') || '(unknown)';

    // タイムスタンプ
    // レビュー本文の日時は、本文の枠の外にある同じ ID のリンク側に付く
    const timeEl = container.querySelector('relative-time') || (container.id
      ? container.closest('.js-timeline-item')?.querySelector(`#${CSS.escape(container.id)}-permalink relative-time`)
      : null);
    const timestamp = timeEl
      ? timeEl.getAttribute('datetime') || timeEl.textContent.trim()
      : '';

    // 本文
    const bodyEl =
      container.querySelector('.js-comment-body .markdown-body') ||
      container.querySelector('.comment-body .markdown-body') ||
      container.querySelector('.markdown-body');
    const body = bodyEl ? MarkdownBuilder.htmlToMarkdown(bodyEl) : '';

    // 本文が空の場合は null を返し、呼び出し元でスキップさせる
    if (!body) return null;

    // ファイルパス（インラインコメントの場合）
    const thread = container.closest('.js-resolvable-timeline-thread-container');
    const filePathEl = thread?.querySelector('.file-header [data-path]');
    let filePath = filePathEl
      ? filePathEl.getAttribute('data-path') || ''
      : '';

    // 新 UI: summary（または見出し行）の a タグからファイルパスを取得
    if (!filePath && thread) {
      const summaryLink = thread.querySelector('summary a') ||
        thread.children[0]?.querySelector('a[href*="#diff-"]');
      if (summaryLink) filePath = summaryLink.textContent.trim();
    }

    // diff コンテキスト（行番号・ソースコード）
    const diffContext = thread ? _extractDiffContext(thread) : undefined;

    // filePath が空文字の場合はプロパティ自体を含めない（undefined 漏れ防止）
    const result = { author, body, timestamp, diffContext };
    if (filePath) result.filePath = filePath;
    // Conversation は discussion_r123、Files changed は r123 という id になる
    const sourceId = (container.id || '').match(/^(?:discussion_)?(r\d+|issuecomment-\d+|pullrequestreview-\d+)$/)?.[1];
    if (sourceId) result.sourceId = sourceId;
    return result;
  }

  /**
   * レビュースレッドから diff コンテキスト（変更行・ソースコード）を抽出する
   * @param {Element} thread - .js-resolvable-timeline-thread-container
   * @returns {{ lineRange: string, diffLines: Array<{prefix: string, lineNum: string, code: string}> }|undefined}
   */
  function _extractDiffContext(thread) {
    // スレッドの展開部分（summary の次の div）
    const contentDiv = thread.children[1];
    if (!contentDiv) return undefined;

    // "Comment on lines +XX to +YY" テキスト
    // ファイル全体へのコメントには差分が無いので、本文中の修正案や埋め込みコードを差分と取り違えない
    const outsideBody = (selector) => Array.from(contentDiv.querySelectorAll(selector))
      .find((el) => !el.closest('.markdown-body'));
    const lineHeaderEl = outsideBody('.f6.py-2');
    let lineRange = '';
    if (lineHeaderEl) {
      lineRange = lineHeaderEl.textContent.trim().replace(/\s+/g, ' ');
    }

    // diff テーブル
    const table = outsideBody('.blob-wrapper table');
    if (!table) return undefined;

    const diffLines = [];
    table.querySelectorAll('tr').forEach((row) => {
      const blobNums = row.querySelectorAll('td.blob-num');
      const codeCell = row.querySelector('td.blob-code');
      if (!codeCell) return;

      const oldNum = blobNums[0] ? blobNums[0].getAttribute('data-line-number') || '' : '';
      const newNum = blobNums[1] ? blobNums[1].getAttribute('data-line-number') || '' : '';
      const isAddition = codeCell.classList.contains('blob-code-addition');
      const isDeletion = codeCell.classList.contains('blob-code-deletion');
      const prefix = isAddition ? '+' : isDeletion ? '-' : ' ';
      const lineNum = newNum || oldNum;
      // blob-code-inner は字下げがコードの一部なので末尾だけ除く。
      // 無い場合のセル全体は HTML の整形空白を含むため両端を除く。
      const innerEl = codeCell.classList.contains('blob-code-inner')
        ? codeCell
        : codeCell.querySelector('.blob-code-inner');
      const code = innerEl ? innerEl.textContent.trimEnd() : codeCell.textContent.trim();

      diffLines.push({ prefix, lineNum, code });
    });

    if (diffLines.length === 0) return undefined;
    return { lineRange, diffLines };
  }

  /**
   * PR 本文のコメントかどうかを判定
   * 注意: closest('.js-discussion') による祖先チェックは、同一 discussion 内の
   * 全コメントを PR 本文と誤判定するリスクがあるため、container 自身の直接判定のみ行う
   */
  function _isPRBodyComment(container) {
    // container 自身が PR 本文を含むかどうかを直接チェック
    if (
      container.querySelector('#issue-body') ||
      container.querySelector('.js-issue-body') ||
      container.querySelector('.react-issue-body')
    ) {
      return true;
    }

    // 新 UI (2025〜): PR 本文コメントは id="pullrequest-*"
    // id プロパティは空文字の場合があるため安全にチェック
    if (typeof container.id === 'string' && container.id.startsWith('pullrequest-')) {
      return true;
    }

    return false;
  }

  /**
   * GitHub PR ページの「N hidden items / Load more…」ボタンをクリックして
   * 折りたたまれた会話を展開する（ライブ DOM 専用）
   * @returns {Promise<void>}
   */
  async function _loadHiddenConversations(assertCurrentPage) {
    // 1500ms × 20 ラウンドで最大 30 秒 UI フリーズしていたのを短縮。
    // 典型的な PR では 1-3 ラウンドで収束するため 5 ラウンド + 500ms でも十分。
    const MAX_ROUNDS = 5;  // 無限ループ防止
    const WAIT_MS = 500;   // 各クリック後の待機時間（turbo stream の UI 反映は通常 200-500ms）

    for (let round = 0; round < MAX_ROUNDS; round++) {
      // GitHub の hidden items ボタンを検索
      // 旧 UI: ajax-pagination-btn、新 UI: turbo-frame 内ボタン
      const buttons = document.querySelectorAll([
        // Progressive disclosure (hidden conversations)
        '.ajax-pagination-btn',
        '.js-timeline-progressive-disclosure-waterfall button[type="submit"]',
        // Turbo frame 内の Load more ボタン
        'turbo-frame button[type="submit"]',
        // 汎用的な「Load more」ボタン（PR タイムライン内のみ）
        '.js-discussion button[data-disable-with]',
      ].join(', '));

      // クリック対象のボタンをフィルタリング（hidden items / Load more テキストを含むもののみ）
      const targets = Array.from(buttons).filter((btn) => {
        const text = btn.textContent.toLowerCase();
        return text.includes('hidden') || text.includes('load more');
      });

      if (targets.length === 0) break;

      console.log(`[ReviewForMD] ${targets.length} 個の "Load more" ボタンをクリックします (round ${round + 1})`);

      for (const btn of targets) {
        try {
          btn.click();
        } catch {
          // クリック失敗は無視（DOM 変更で要素が消える場合がある）
        }
      }

      // コンテンツが読み込まれるまで待機
      await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
      assertCurrentPage();
    }
  }

  /**
   * 全データを取得して Markdown を生成する
   *
   * GitHub の PR ページでは、レビュースレッドの展開/折りたたみ状態がページロードごとに異なり、
   * ライブ DOM だけでは全てのインラインレビューコメントを取得できない場合がある。
   * そのため、DOM 抽出後に PR ページの HTML を fetch して DOMParser で再パースし、
   * 不足しているスレッドを補完する（DevOps の API フォールバックと同様のアプローチ）。
   * @returns {Promise<string>}
   */
  async function extractAll() {
    const pageUrl = location.href;
    const assertCurrentPage = () => {
      if (location.href !== pageUrl) throw new Error(Localizer.t('errorPageSwitchedPr', undefined, 'The PR page changed, so extraction was stopped'));
    };
    // 折りたたまれた会話を展開してから抽出
    await _loadHiddenConversations(assertCurrentPage);
    assertCurrentPage();
    const body = getBody();

    const bodyMeta = _getBodyMeta();

    const domThreads = getComments();

    // HTML fetch で、サブタブの DOM に無い本文や表示されていないレビュースレッドを補完
    let fetched = null;
    try {
      fetched = await _fetchConversation(_normalizePrConversationUrl(pageUrl, pageUrl));
    } catch (e) {
      console.warn('[ReviewForMD] HTML fetch による補完取得に失敗:', e);
    }
    assertCurrentPage();

    // DOM スレッドを優先し、fetch で追加取得したスレッドをマージして重複除去
    const threads = fetched && fetched.threads.length > 0
      ? MarkdownBuilder.deduplicateThreads([...domThreads, ...fetched.threads])
      : domThreads;

    const added = threads.length - domThreads.length;
    if (added > 0) {
      console.log(`[ReviewForMD] HTML fetch により ${added} 件のスレッドを補完しました`);
    }

    const mergedBody = body || fetched?.body || '';

    // 404 や未ログインの画面を成功として保存しない。document.title 由来の題名は判定に使わない。
    if (
      !getTitle(document.documentElement) && !fetched?.title &&
      !mergedBody && threads.length === 0 &&
      !new RegExp(`Pull Request ${getPRNumber()}(?!\\d)`).test(document.title)
    ) {
      throw new Error(Localizer.t('errorGithubPageUnavailable', undefined, 'Could not load the GitHub PR page. Check that you are signed in.'));
    }

    return MarkdownBuilder.buildFullMarkdown({
      title: `${getTitle() || fetched?.title || ''} ${getPRNumber()}`,
      body: _withIncompleteNote(mergedBody, !fetched || fetched.incomplete),
      bodyAuthor: bodyMeta.author || fetched?.bodyMeta.author || '',
      bodyTimestamp: bodyMeta.timestamp || fetched?.bodyMeta.timestamp || '',
      threads,
    });
  }

  /** 取得漏れの可能性がある場合に本文の末尾へ付ける警告 */
  function _withIncompleteNote(body, incomplete) {
    if (!incomplete) return body;
    // l10n-ignore: 生成する Markdown に付与する警告文（生成物の文言は今回の対象外）
    const note = '> ⚠️ 本文やレビューコメントの一部を取得できていない可能性があります。PR ページで内容を確認してください。';
    return body ? `${body}\n\n${note}` : note;
  }

  /**
   * Conversation ページの HTML を取得・解析し、隠れた会話も読み込んで抽出する。
   * @param {string} conversationUrl - 正規化済みの Conversation URL
   * @returns {Promise<{title: string, body: string, bodyMeta: object, threads: Array<Array>, incomplete: boolean}>}
   */
  async function _fetchConversation(conversationUrl) {
    let { response: res, text: html } = await RfmdFetch.withText(
      conversationUrl,
      { credentials: 'include' }
    );
    if (!res.ok) throw new Error(`GitHub PR fetch failed: HTTP ${res.status}`);

    // 大規模 PR (500 コメント超) では HTML が数 MB になる。await をまたぐと
    // V8 の逃げ最適化が効かず GC されにくいので、パース後に明示的に参照を切る。
    const doc = new DOMParser().parseFromString(html, 'text/html');
    html = null;

    // 題名の無い 200 応答はログイン画面や soft 404 とみなし、取得成功として扱わない。
    const title = getTitle(doc);
    if (!title) {
      throw new Error(Localizer.t('errorGithubPageUnavailable', undefined, 'Could not load the GitHub PR page. Check that you are signed in.'));
    }

    // hidden conversations（turbo-frame）の追加読み込み
    const incomplete = await _fetchHiddenConversations(doc, conversationUrl);

    const { threads, unread } = _extractCommentsFromDoc(doc);
    return {
      title,
      body: getBody(doc),
      bodyMeta: _getBodyMeta(doc),
      threads,
      incomplete: incomplete || unread,
    };
  }

  /**
   * 任意の PR URL から HTML を取得し、DOMParser でパースして Markdown を返す。
   * PR 一覧ページから個別 PR をダウンロードする際に使用。
   * @param {string} prUrl - PR 詳細ページの URL
   * @returns {Promise<{title: string, markdown: string}>}
   */
  async function extractByPrUrl(prUrl) {
    // 外部から渡される prUrl は念のためオリジン一致を検証してから credentials 付き fetch
    if (!_isSameOrigin(prUrl, location.href)) {
      throw new Error(Localizer.t('errorCrossOriginPrUrl', [String(prUrl)], 'Cross-origin PR URLs are not supported: $1'));
    }
    const normalizedPrUrl = _normalizePrConversationUrl(prUrl, location.href);
    const { title, body, bodyMeta, threads, incomplete } =
      await _fetchConversation(normalizedPrUrl);

    const prNum = (normalizedPrUrl.match(/\/pull\/(\d+)/) || [])[1] || '';

    const fullTitle = prNum ? `${title} #${prNum}` : title;
    const markdown = MarkdownBuilder.buildFullMarkdown({
      title: fullTitle.trim(),
      body: _withIncompleteNote(body, incomplete),
      bodyAuthor: bodyMeta.author,
      bodyTimestamp: bodyMeta.timestamp,
      threads,
    });

    return { title, markdown };
  }

  /**
   * DOMParser でパースした doc 内の turbo-frame / pagination リンクを
   * 追加 fetch して hidden conversations を doc に挿入する
   * @param {Document} doc - パース済みドキュメント
   * @param {string} baseUrl - 元の PR URL（相対 URL 解決用）
   * @returns {Promise<boolean>} 取得できなかった会話が残る可能性があれば true
   */
  async function _fetchHiddenConversations(doc, baseUrl) {
    // 失敗した要素は doc から除くので、同じ URL を繰り返し取得することはない。
    const MAX_ROUNDS = 20;
    const CONCURRENCY = 6; // 解決済みスレッドが多い PR で 429 を招かないための上限
    const deadline = Date.now() + 60000; // 応答が遅い PR で待ち続けないための全体の上限
    let incomplete = false;

    // 解決済み・古い差分のスレッドは枠だけが届き、中身は別 URL から遅延読み込みされる
    const requestedThreads = new Set();
    const deferredThreads = () => Array.from(doc.querySelectorAll(
      '.js-resolvable-timeline-thread-container[data-deferred-content-url], ' +
      '.js-resolvable-timeline-thread-container[data-deferred-details-content-url]'
    )).filter((thread) => !thread.querySelector(`.review-comment, .timeline-comment, ${AUTOMATED_COMMENT}`));

    // turbo-frame の src 属性、または pagination form の action 属性から URL を収集
    const collectPending = () => {
      const frameSrcs = [];

      // turbo-frame[src] — GitHub がまだ読み込んでいない hidden items
      doc.querySelectorAll('turbo-frame[src]').forEach((frame) => {
        const src = frame.getAttribute('src');
        if (src) frameSrcs.push({ url: src, el: frame });
      });

      // ajax-pagination-btn の form の action
      // ※ el は form 自体を指す（親要素にすると兄弟のスレッドコンテナまで削除してしまう）
      doc.querySelectorAll('.ajax-pagination-btn').forEach((btn) => {
        const form = btn.closest('form');
        const action = form ? form.getAttribute('action') : null;
        // 1 つの form に「N hidden items」「Load more…」の 2 ボタンがある
        if (action && !frameSrcs.some((f) => f.el === form)) frameSrcs.push({ url: action, el: form });
      });

      deferredThreads().forEach((thread) => {
        if (requestedThreads.has(thread)) return;
        const url = thread.getAttribute('data-deferred-content-url') ||
          thread.getAttribute('data-deferred-details-content-url');
        // 差し替えるのは読み込み中の仮表示だけ。枠（ファイル名の見出し）は残す。
        const placeholder = thread.querySelector('include-fragment');
        if (url && placeholder) frameSrcs.push({ url, el: placeholder, thread });
      });
      return frameSrcs;
    };

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const frameSrcs = collectPending();
      if (frameSrcs.length === 0) break;

      console.log(`[ReviewForMD] fetch: ${frameSrcs.length} 個の hidden conversations を取得 (round ${round + 1})`);

      frameSrcs.forEach(({ thread }) => { if (thread) requestedThreads.add(thread); });

      // 各 frame/pagination を並列 fetch して高速化
      const results = [];
      for (let i = 0; i < frameSrcs.length; i += CONCURRENCY) {
        if (Date.now() > deadline) {
          results.push(...frameSrcs.slice(i).map(({ el }) => ({ el, skip: true })));
          break;
        }
        results.push(...await Promise.all(frameSrcs.slice(i, i + CONCURRENCY).map(async ({ url, el }) => {
          try {
            const absUrl = new URL(url, baseUrl).href;
            // セキュリティ: DOMParser 経由で取り込まれた任意 URL を credentials:'include' で
            // そのまま叩くと cookie 外部送信の経路になる。必ず baseUrl と同一オリジンに限定。
            if (!_isSameOrigin(absUrl, baseUrl)) {
              console.warn('[ReviewForMD] クロスオリジン fetch をスキップ:', _redactUrl(absUrl));
              return { el, skip: true };
            }
            let { response: resp, text: fragmentHtml } = await RfmdFetch.withText(
              absUrl,
              { credentials: 'include' }
            );
            if (!resp.ok) return { el, skip: true };
            const result = { el, fragmentHtml };
            fragmentHtml = null; // GC 促進: DOMParser.parseFromString() 前に文字列参照を解放
            return result;
          } catch (e) {
            console.warn(`[ReviewForMD] hidden conversation の取得に失敗: ${_redactUrl(url, baseUrl)}`, e);
            return { el, skip: true };
          }
        })));
      }

      // 取得した HTML フラグメントを元の doc に挿入
      for (const r of results) {
        if (!r) continue;
        // 失敗・スキップした el も doc から取り除いて、次ラウンドでの再収集を防ぐ。
        // （放置すると 429 Too Many Requests 時に同一 URL が最大 ROUND 数回 fetch される）
        if (r.skip) {
          incomplete = true;
          try { r.el.remove(); } catch { /* 既に外れている等 */ }
          continue;
        }
        const fragmentDoc = new DOMParser().parseFromString(r.fragmentHtml, 'text/html');

        // turbo-frame レスポンスがフル HTML ドキュメントの場合、
        // body 全体をインポートすると PR ページ全体の重複コピーが入り込む。
        // マッチする turbo-frame ID の中身だけを取り出す（fail-closed: 見つからなければスキップ）
        let content = null;
        const frameId = r.el.getAttribute('id');
        if (frameId) {
          const matchingFrame = fragmentDoc.querySelector(`turbo-frame#${CSS.escape(frameId)}`);
          if (matchingFrame) {
            content = matchingFrame;
          }
        }
        // turbo-frame 以外（pagination form 等）、またはフレーム ID なしの場合は body をそのまま使用
        if (!content) {
          // フルHTMLドキュメント判定: <head> にコンテンツがあればフルページとみなしスキップ
          if (fragmentDoc.head && fragmentDoc.head.children.length > 0) {
            console.warn('[ReviewForMD] turbo-frame レスポンスがフルHTMLのためスキップ');
            // スキップ時も el を取り除いて再収集を防ぐ
            try { r.el.remove(); } catch {}
            incomplete = true;
            continue;
          }
          content = fragmentDoc.body;
        }

        if (content) {
          while (content.firstChild) {
            r.el.parentNode.insertBefore(
              doc.importNode(content.firstChild, true),
              r.el
            );
            content.removeChild(content.firstChild);
          }
          r.el.remove();
        }
      }
    }

    // 中身を取れなかったスレッドの枠が残っていれば、取得漏れとして扱う
    return incomplete || deferredThreads().length > 0 || collectPending().length > 0;
  }

  /**
   * パース済み Document からコメントスレッドを抽出
   * _extractTimelineComments / _extractReviewThreadsGrouped を root パラメータで共通化
   */
  function _extractCommentsFromDoc(doc) {
    const threads = [];
    const timelineComments = [];
    _extractTimelineComments(timelineComments, doc);
    timelineComments.forEach((c) => threads.push([c]));
    const unread = _extractReviewThreadsGrouped(threads, doc);
    return { threads: MarkdownBuilder.deduplicateThreads(threads), unread };
  }

  return { getTitle, getPRNumber, getBody, getComments, extractAll, extractByPrUrl };
})();
