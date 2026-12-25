/**
 * Azure DevOps プルリクエスト データ抽出モジュール
 *
 * DevOps は SPA で DOM が動的にレンダリングされるため、
 * REST API を優先し、DOM は API 取得に失敗した部分の代替と補完に利用する。
 */
var DevOpsExtractor = DevOpsExtractor || (() => {
  // タイムアウト・再試行・失敗応答の解放は src/lib/fetch_utils.js の
  // RfmdFetch.withText / withJson が行う。

  /**
   * PR タイトルを取得する
   * @returns {string}
   */
  function getTitle() {
    // ページタイトルから取得（最も確実）
    // 例: "Pull request 12567: タイトル - Repos"
    //     "Pull Request 123 - タイトル - Repos"
    const titleMatch = document.title.match(
      /Pull Request \d+\s*[-–:]\s*(.+?)(?:\s*[-–]\s*Repos)?$/i
    );
    if (titleMatch) return titleMatch[1].trim();

    // bolt ヘッダーのタイトルテキスト（PR 番号の横に表示される）
    // .bolt-header-title-area 直下の .body-l のみ対象（Description 等を拾わないよう限定）
    const headerTitle = document.querySelector(
      '.bolt-header-title-area > .flex-row .body-l, ' +
      '.bolt-header-title-area > .body-l'
    );
    if (headerTitle) {
      const text = headerTitle.textContent.trim();
      if (text && text !== 'Description') return text;
    }

    // さらにフォールバック: bolt-header 内の大きめテキスト
    const anyTitle = document.querySelector('.bolt-header-title-area');
    if (anyTitle) {
      const text = anyTitle.textContent.trim();
      const cleaned = text.replace(/^\d+\s*[-–:]\s*/, '').trim();
      if (cleaned && cleaned !== 'Description') return cleaned;
    }

    // 最終フォールバック: document.title をクリーンアップして使用
    // 形式が Pull Request パターンに一致しなかった場合でも
    // " - Repos" サフィックスを除去して使う
    const rawPageTitle = document.title
      .replace(/\s*[-–]\s*Repos\s*$/i, '')
      .trim();
    if (rawPageTitle && rawPageTitle !== document.title.trim()) return rawPageTitle;

    return '';
  }

  /**
   * PR 番号を取得する
   * @returns {string}
   */
  function getPRNumber() {
    // URL から取得
    const match = location.pathname.match(/\/pullrequest\/(\d+)/i);
    if (match) return `#${match[1]}`;

    // data 属性から取得
    const prIdEl = document.querySelector('[data-pullRequestId]');
    if (prIdEl) return `#${prIdEl.getAttribute('data-pullRequestId')}`;

    return '';
  }

  // Overview タブの説明セクションの候補（先頭2つは説明専用、残りは汎用）
  const BODY_SELECTORS = [
    '.repos-pr-description .rendered-markdown',
    '.repos-overview-description .rendered-markdown',
    '.bolt-card-content .rendered-markdown',
    '.repos-overview .rendered-markdown',
  ];

  // 汎用候補はコメント内の要素にも一致するため除外する
  const COMMENT_CONTAINERS = '.repos-discussion-thread, .discussion-thread, .comment-thread, ' +
    '.repos-discussion-comment, .vc-discussion-thread-comment';

  /**
   * @param {string[]} selectors
   * @returns {string} 最初に見つかったコメント外の要素の Markdown
   */
  function _queryBody(selectors) {
    for (const selector of selectors) {
      const el = Array.from(document.querySelectorAll(selector))
        .find((candidate) => !candidate.closest(COMMENT_CONTAINERS));
      if (el) return MarkdownBuilder.htmlToMarkdown(el);
    }
    return '';
  }

  /**
   * PR 本文を取得する
   * @returns {string}
   */
  function getBody() {
    return _queryBody(BODY_SELECTORS);
  }

  /**
   * 全レビューコメントをスレッド単位で取得する（DOM ベース）
   * @returns {Array<Array<{author:string, body:string, filePath?:string, timestamp?:string}>>}
   */
  function getComments() {
    const threads = [];

    _extractActivityComments(threads);

    return MarkdownBuilder.deduplicateThreads(threads);
  }

  /**
   * Activity タブのディスカッションコメントをスレッド単位で抽出
   * @param {Array<Array>} out - スレッドの配列（各要素はコメントの配列）
   */
  function _extractActivityComments(out) {
    // .repos-discussion-thread を1スレッドとして扱う
    const threadEls = document.querySelectorAll('.repos-discussion-thread');
    if (threadEls.length > 0) {
      threadEls.forEach((threadEl) => {
        const { filePath, diffContext } = _extractFileHeaderContext(threadEl);

        const threadComments = [];
        const commentEls = threadEl.querySelectorAll(
          '.repos-discussion-comment, .vc-discussion-thread-comment'
        );
        commentEls.forEach((el) => {
          const comment = _parseDevOpsComment(el);
          if (comment && comment.body) {
            _decorateFirstComment(comment, threadComments.length === 0, filePath, diffContext);
            threadComments.push(comment);
          }
        });
        if (threadComments.length > 0) out.push(threadComments);
      });
      return;
    }

    // フォールバック: discussion-thread / comment-thread を1スレッドとして扱う
    const legacyThreads = document.querySelectorAll('.discussion-thread, .comment-thread');
    legacyThreads.forEach((thread) => {
      const threadComments = [];
      const commentEls = thread.querySelectorAll('.comment-content');
      if (commentEls.length === 0) {
        const comment = _parseDevOpsComment(thread);
        if (comment && comment.body) threadComments.push(comment);
      } else {
        commentEls.forEach((el) => {
          const comment = _parseDevOpsComment(el);
          if (comment && comment.body) threadComments.push(comment);
        });
      }
      if (threadComments.length > 0) out.push(threadComments);
    });
  }

  /**
   * DevOps コメント要素から情報を抽出する
   */
  function _parseDevOpsComment(container) {
    // 著者（具体的なセレクタから汎用へフォールバック）
    const authorSelectors = [
      '.repos-discussion-comment-header .font-weight-semibold',
      '.vc-discussion-thread-comment-header .identity-name',
      '.comment-header .identity-name',
      '.font-weight-semibold',
      '.identity-name',
    ];
    let author = '';
    for (const sel of authorSelectors) {
      const el = container.querySelector(sel);
      if (el) { author = el.textContent.trim(); break; }
    }

    // タイムスタンプ
    const timeSelectors = [
      '.vc-discussion-thread-comment-header .ago',
      '.comment-header .ago',
      'time',
      '.ago',
    ];
    let timestamp = '';
    for (const sel of timeSelectors) {
      const el = container.querySelector(sel);
      if (el) {
        timestamp = el.getAttribute('datetime') || el.getAttribute('title') || el.textContent.trim();
        break;
      }
    }

    // 本文（markdown-content / rendered-markdown を優先）
    const bodySelectors = [
      '.markdown-content',
      '.rendered-markdown',
      '.comment-content .rendered-markdown',
    ];
    let body = '';
    for (const sel of bodySelectors) {
      const el = container.querySelector(sel);
      if (el) { body = MarkdownBuilder.htmlToMarkdown(el); break; }
    }
    // フォールバック: コンテナ自体が markdown 系クラスの場合
    if (!body && (container.classList.contains('rendered-markdown') || container.classList.contains('markdown-content'))) {
      body = MarkdownBuilder.htmlToMarkdown(container);
    }

    return { author, body, timestamp };
  }

  /**
   * スレッド要素の前の兄弟要素 .comment-file-header からファイルパスと diff コンテキストを取得する。
   * comment-file-header から取得できない場合は、従来のセレクタでフォールバックする。
   * @param {Element} el - スレッド要素
   * @returns {{ filePath: string, diffContext: object|undefined }}
   */
  function _extractFileHeaderContext(el) {
    let filePath = '';
    let diffContext;
    const prevSibling = el.previousElementSibling;
    if (prevSibling && prevSibling.classList.contains('comment-file-header')) {
      const linkEl = prevSibling.querySelector('.comment-file-header-link');
      if (linkEl) filePath = linkEl.textContent.trim();
      if (!filePath) {
        const pathEl = prevSibling.querySelector('.secondary-text');
        if (pathEl) filePath = pathEl.textContent.trim();
      }
      diffContext = _extractDiffContext(prevSibling);
    }
    // フォールバック: 従来のセレクタ（ファイルコンテナ内のヘッダーから取得）
    if (!filePath) {
      const fileContainer = el.closest('.repos-summary-item, .file-container');
      const filePathEl = fileContainer?.querySelector(
        '.repos-summary-header .file-name-link, .repos-summary-header-path'
      );
      if (filePathEl) filePath = filePathEl.textContent.trim();
    }
    return { filePath, diffContext };
  }

  /**
   * スレッドの先頭コメントにファイルパスと diff コンテキストを付与するヘルパー
   * @param {object} comment - コメントオブジェクト
   * @param {boolean} isFirst - スレッド内の最初のコメントかどうか
   * @param {string} filePath
   * @param {object|undefined} diffContext
   */
  function _decorateFirstComment(comment, isFirst, filePath, diffContext) {
    if (!isFirst) return;
    if (filePath) comment.filePath = filePath;
    if (diffContext) comment.diffContext = diffContext;
  }

  /**
   * 行範囲テキスト（「行 X-Y」or「行 X」）を生成する
   * @param {number|string} start
   * @param {number|string} end
   * @returns {string}
   */
  function _formatLineRange(start, end) {
    // l10n-ignore: 生成する Markdown の対象行ラベル（生成物の文言は今回の対象外）
    if (start && end && start !== end) return `行 ${start}-${end}`;
    // l10n-ignore: 生成する Markdown の対象行ラベル（生成物の文言は今回の対象外）
    if (start) return `行 ${start}`;
    return '';
  }

  /**
   * API レスポンスのスレッド配列をパースして統一形式に変換する
   * fetchViaApi / extractByPrUrl の共通処理。
   * @param {{ value?: Array }} threadsResponse - threads API レスポンス
   * @returns {{ apiThreads: Array, rawApiThreads: Array }}
   */
  function _parseApiThreads(threadsResponse) {
    const apiThreads = [];
    const rawApiThreads = [];
    const threadValues = threadsResponse?.value;
    if (!Array.isArray(threadValues)) return { apiThreads, rawApiThreads };

    threadValues.forEach((thread) => {
      if (!Array.isArray(thread.comments)) return;
      const tc = thread.threadContext;
      let lineRange = '';
      if (tc) {
        const start = tc.rightFileStart?.line || tc.leftFileStart?.line;
        const end = tc.rightFileEnd?.line || tc.leftFileEnd?.line;
        lineRange = _formatLineRange(start, end);
      }
      const threadComments = [];
      thread.comments.forEach((c) => {
        if (c.commentType === 'system') return;
        const body = _closeOpenFence(c.content ?? '');
        if (!body) return;
        const comment = {
          author: c.author?.displayName || '',
          body,
          filePath: tc?.filePath || undefined,
          timestamp: c.publishedDate || '',
        };
        // 行範囲はスレッドの最初のユーザーコメントにのみ付与
        if (threadComments.length === 0 && lineRange) {
          comment.diffContext = { lineRange, diffLines: [] };
        }
        threadComments.push(comment);
      });
      if (threadComments.length > 0) {
        apiThreads.push(threadComments);
        rawApiThreads.push(thread);
      }
    });
    return { apiThreads, rawApiThreads };
  }

  /* ── REST API フォールバック ───────────────────── */

  /**
   * REST API 経由で PR 情報と threads を取得する
   *
   * 2つは別々の権限境界を持つため、片方が失敗してももう片方は使う。
   * @param {{ baseUrl: string, repo: string, prId: string, repoAdded?: boolean } | null} [urlInfoOverride]
   *   extractAll() から URL スナップショットを渡すことで SPA 遷移中の URL 変化による
   *   urlInfo 不整合（P0#3 URL race）を防ぐ。省略時は内部で _parseDevOpsUrl() を呼ぶ。
   * @returns {Promise<{prOk: boolean, threadsOk: boolean, prError: string, title: string, body: string, threads: Array, rawApiThreads: Array, urlInfo: object}|null>}
   *   urlInfo は実際に使った URL（コレクション直下の URL で 400 になった場合は切替後のもの）
   */
  async function fetchViaApi(urlInfoOverride) {
    let urlInfo = urlInfoOverride || _parseDevOpsUrl();
    if (!urlInfo) return null;

    const fetchPr = (info, suffix = '') => _fetchJson(
      `${info.baseUrl}/_apis/git/repositories/${info.repo}/pullRequests/${info.prId}${suffix}?api-version=7.1`
    );
    let [prResult, threadsResult] = await Promise.allSettled([
      fetchPr(urlInfo),
      fetchPr(urlInfo, '/threads'),
    ]);

    // 任意名のコレクションでは URL からプロジェクト名の省略を判別できないため、400 のときだけ試す
    if (prResult.reason?.status === 400 && !urlInfo.repoAdded && !_isGuid(urlInfo.repo)) {
      const alt = { ...urlInfo, baseUrl: `${urlInfo.baseUrl}/${urlInfo.repo}`, repoAdded: true };
      const [retried] = await Promise.allSettled([fetchPr(alt)]);
      if (retried.status === 'fulfilled') {
        urlInfo = alt;
        prResult = retried;
        [threadsResult] = await Promise.allSettled([fetchPr(alt, '/threads')]);
      }
    }

    [prResult, threadsResult].forEach((result) => {
      if (result.status === 'rejected') console.warn('[ReviewForMD] API fetch failed:', result.reason);
    });

    const prData = prResult.value;
    const { apiThreads, rawApiThreads } = _parseApiThreads(threadsResult.value);
    return {
      prOk: prResult.status === 'fulfilled',
      threadsOk: threadsResult.status === 'fulfilled',
      prError: String(prResult.reason?.message || prResult.reason || ''),
      title: prData?.title || '',
      body: _closeOpenFence(prData?.description || ''),
      threads: apiThreads,
      rawApiThreads,
      urlInfo,
    };
  }

  /**
   * 生の Markdown で閉じ忘れたコードフェンスを末尾で閉じる（後続のコメントがコード扱いになるのを防ぐ）
   * @param {string} markdown
   * @returns {string}
   */
  function _closeOpenFence(markdown) {
    let fence = null; // { indent, marker, inList }
    let inList = false;
    for (const line of markdown.split(/\r?\n/)) {
      if (fence) {
        const indent = line.search(/\S/);
        // リスト項目内のフェンスは、字下げが浅い行で項目ごと終わる
        if (fence.inList && indent >= 0 && indent < fence.indent) {
          fence = null;
        } else {
          const close = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
          if (close && close[1][0] === fence.marker[0] && close[1].length >= fence.marker.length
            && indent <= fence.indent + 3) {
            fence = null;
          }
          continue;
        }
      }

      const item = line.match(/^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/);
      if (item) inList = true;
      else if (/^\S/.test(line)) inList = false;

      const rest = item ? line.slice(item[0].length) : line;
      const open = rest.match(/^([ \t]*)(`{3,}(?=[^`]*$)|~{3,})/);
      if (!open) continue;
      const indent = (item ? item[0].length : 0) + open[1].length;
      // リスト外の4文字以上の字下げは、フェンスではなくコードブロック
      if (!inList && indent > 3) continue;
      fence = { indent, marker: open[2], inList: inList && indent > 0 };
    }
    return fence ? `${markdown}\n${' '.repeat(fence.indent)}${fence.marker}` : markdown;
  }

  /** @param {string} value */
  function _isGuid(value) {
    return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
  }

  /**
   * DevOps の URL をパースして API ベース URL、リポジトリ名、PR ID を返す。
   * 貪欲マッチ (.*) を使い、最後の /_git/ の直前までをベースURLとする。
   * 例: /org/collection/project/_git/repo/pullrequest/123
   *   → baseUrl=/org/collection/project, repo=repo, prId=123
   * パスに /_git/ が複数含まれる場合でも最後のものを使用するため意図通り動作する。
   *
   * @param {string} [url] - パース対象の URL（省略時は現在のページ URL）
   */
  function _parseDevOpsUrl(url) {
    let origin, path;
    if (url) {
      try {
        const u = new URL(url, location.origin);
        origin = u.origin;
        path = u.pathname;
      } catch {
        return null;
      }
    } else {
      origin = location.origin;
      path = location.pathname;
    }
    // 貪欲マッチで最後の /_git/ の直前まで取得する
    const match = path.match(/^(.*)\/_git\/([^/]+)\/pullrequest\/(\d+)/i);
    if (!match) return null;

    // プロジェクト名とリポジトリ名が同じ短縮 URL は、API 側でプロジェクト名を補う
    const { hostname } = new URL(origin);
    const segments = match[1].split('/').filter(Boolean);
    const isDefaultCollection = (name) => name?.toLowerCase() === 'defaultcollection';
    let omitted;
    if (hostname === 'dev.azure.com') {
      omitted = segments.length === 1;
    } else if (hostname.endsWith('.visualstudio.com')) {
      omitted = segments.length === 0 || (segments.length === 1 && isDefaultCollection(segments[0]));
    } else {
      omitted = isDefaultCollection(segments[segments.length - 1]);
    }
    const repoAdded = omitted && !_isGuid(match[2]);

    return {
      baseUrl: `${origin}${match[1]}${repoAdded ? `/${match[2]}` : ''}`,
      repo: match[2],
      prId: match[3],
      repoAdded,
    };
  }

  /**
   * セキュリティ: credentials:'include' を同一オリジンのみに制限し、
   * 認証情報の意図しない外部送信を防止する。
   * DevOps の全 API URL は _parseDevOpsUrl() 由来で常に location.origin と同一なため、
   * 単引数で location.origin と直接比較する形式を採用。
   * （github_extractor.js は DOMParser 用に baseUrl 引数あり・
   *   sharepoint_extractor.js は *.sharepoint.com ホワイトリスト形式の _isSharePointOrigin）
   * @param {string} url
   * @returns {boolean} 同一オリジンなら true
   */
  function _isSameOrigin(url) {
    const parsed = new URL(url, location.origin);
    return parsed.origin === location.origin;
  }

  async function _fetchJson(url) {
    if (!_isSameOrigin(url)) {
      throw new Error(Localizer.t('errorCrossOriginRequest', [String(new URL(url, location.origin).origin)], 'Cross-origin requests are not allowed: $1'));
    }
    const { response: res, json } = await RfmdFetch.withJson(url, { credentials: 'include' });
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return json;
  }

  /**
   * テキスト（非JSON）を同一オリジンから安全に取得するヘルパー
   * @param {string} url
   * @returns {Promise<string|null>} テキスト内容。失敗時は null
   */
  async function _fetchText(url) {
    if (!_isSameOrigin(url)) return null;
    try {
      const { response: res, text } = await RfmdFetch.withText(url, { credentials: 'include' });
      return res.ok ? text : null;
    } catch {
      return null;
    }
  }

  /* ── Items API による差分コード補完 ────────────── */

  /**
   * PR のイテレーション一覧を取得し、iterationId → { sourceCommitId, commonCommitId } のマップを返す
   * @param {{ baseUrl: string, repo: string, prId: string }} urlInfo
   * @returns {Promise<Map<number, { sourceCommitId: string, commonCommitId: string }>>}
   */
  async function _fetchIterations(urlInfo) {
    const data = await _fetchJson(
      `${urlInfo.baseUrl}/_apis/git/repositories/${urlInfo.repo}/pullRequests/${urlInfo.prId}/iterations?api-version=7.1`
    );
    const map = new Map();
    if (Array.isArray(data?.value)) {
      data.value.forEach((iter) => {
        if (iter.id && iter.sourceRefCommit?.commitId) {
          map.set(iter.id, {
            sourceCommitId: iter.sourceRefCommit.commitId,
            commonCommitId: iter.commonRefCommit?.commitId || iter.targetRefCommit?.commitId || '',
          });
        }
      });
    }
    return map;
  }

  /**
   * 指定コミット時点のファイル内容を取得する
   * @param {{ baseUrl: string, repo: string }} urlInfo
   * @param {string} filePath - ファイルパス（/CooKai/... 形式）
   * @param {string} commitId - コミット SHA
   * @returns {Promise<string|null>} ファイル内容テキスト。404（削除/移動済み）は null
   */
  async function _fetchFileContent(urlInfo, filePath, commitId) {
    // path はクエリ値なので encodeURIComponent で完全にエスケープする。
    // encodeURI だと & ? # + が素通しになり、それらを含むファイル名
    // （例: `foo&bar.cs` / `foo+bar.cs`）でクエリ構造が壊れて別ファイルの取得や 404 になる。
    // 区切りの / は %2F になるが、Items API はクエリ値のデコード後にパスとして解釈するため問題ない。
    const url = `${urlInfo.baseUrl}/_apis/git/repositories/${urlInfo.repo}/items`
      + `?path=${encodeURIComponent(filePath)}&version=${commitId}&versionType=commit&api-version=7.1`;
    return _fetchText(url);
  }

  /**
   * FileDiffs API で行レベルの変更ブロック情報を取得する
   *
   * POST /_apis/git/repositories/{repo}/FileDiffs で
   * lineDiffBlocks（changeType + 行番号 + 行数）を取得する。
   * 行のテキスト内容は含まれないため、Items API と組み合わせて使用する。
   *
   * @param {{ baseUrl: string, repo: string }} urlInfo
   * @param {string} filePath - ファイルパス（/CooKai/... 形式）
   * @param {string} baseCommitId - ベースコミット SHA（target ブランチ側）
   * @param {string} targetCommitId - ターゲットコミット SHA（source ブランチ側）
   * @returns {Promise<Array<{changeType: number, originalLineNumberStart: number, originalLinesCount: number, modifiedLineNumberStart: number, modifiedLinesCount: number}>|null>}
   */
  async function _fetchFileDiffs(urlInfo, filePath, baseCommitId, targetCommitId) {
    const url = `${urlInfo.baseUrl}/_apis/git/repositories/${urlInfo.repo}/FileDiffs?api-version=7.2-preview.1`;
    if (!_isSameOrigin(url)) return null;
    try {
      const { response: res, json: data } = await RfmdFetch.withJson(url, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseVersionCommit: baseCommitId,
          targetVersionCommit: targetCommitId,
          fileDiffParams: [{ path: filePath, originalPath: filePath }],
        }),
      });
      if (!res.ok) return null;
      // レスポンスは FileDiff の配列（1ファイルのみリクエストしたので [0]）
      return data?.[0]?.lineDiffBlocks || null;
    } catch {
      return null;
    }
  }

  /**
   * ファイル内容から対象行の前後を含むコードスニペットを抽出する（フォールバック用）
   * FileDiffs API が使えない場合に使用。全行がコンテキスト行（prefix=' '）になる。
   * @param {string} fileContent - ファイル全文テキスト
   * @param {number} startLine - 開始行番号（1-based）
   * @param {number} endLine - 終了行番号（1-based）
   * @param {number} [contextLines=3] - 前後に含めるコンテキスト行数
   * @returns {Array<{prefix: string, lineNum: string, code: string}>}
   */
  function _extractLinesAroundTarget(fileContent, startLine, endLine, contextLines = 3) {
    const lines = fileContent.split(/\r?\n/);
    const from = Math.max(0, startLine - 1 - contextLines);
    const to = Math.min(lines.length, endLine + contextLines);
    const result = [];
    for (let i = from; i < to; i++) {
      result.push({
        prefix: ' ',
        lineNum: String(i + 1),
        code: lines[i],
      });
    }
    return result;
  }

  /**
   * FileDiffs の lineDiffBlocks と両側のファイル内容から +/- 付き diff を生成する
   *
   * lineDiffBlocks の changeType:
   *   0 = None（変更なし）, 1 = Add（追加）, 2 = Delete（削除）, 3 = Edit（編集）
   *
   * コメント対象行（startLine〜endLine）の前後 contextLines 行を含む範囲で、
   * 変更ブロックに基づいて +/- prefix を付与する。
   *
   * @param {Array} lineDiffBlocks - FileDiffs API の lineDiffBlocks
   * @param {string} baseContent - ベース（target ブランチ）側のファイル内容
   * @param {string} modifiedContent - 変更（source ブランチ）側のファイル内容
   * @param {number} startLine - コメント対象の開始行番号（modified 側, 1-based）
   * @param {number} endLine - コメント対象の終了行番号（modified 側, 1-based）
   * @param {number} [contextLines=3] - 前後に含めるコンテキスト行数
   * @returns {Array<{prefix: string, lineNum: string, code: string}>}
   */
  function _buildDiffWithBlocks(lineDiffBlocks, baseContent, modifiedContent, startLine, endLine, contextLines = 3) {
    const baseLines = baseContent.split(/\r?\n/);
    const modLines = modifiedContent.split(/\r?\n/);

    // modified 側の行番号に対する変更種別マップを構築
    // modifiedLineMap[lineNum] = 'add' | 'edit-add'
    // baseLineMap[lineNum] = 'delete' | 'edit-delete'
    const modifiedLineMap = new Map(); // modified 側行番号(1-based) → 変更種別
    // deletedBlocks: base 側の削除ブロック情報 [{baseStart, baseCount, beforeModifiedLine}]
    const deletedBlocks = [];

    for (const block of lineDiffBlocks) {
      const ct = block.changeType;
      if (ct === 1) {
        // Add: modified 側にのみ存在する追加行
        for (let i = 0; i < block.modifiedLinesCount; i++) {
          modifiedLineMap.set(block.modifiedLineNumberStart + i, 'add');
        }
      } else if (ct === 2) {
        // Delete: base 側にのみ存在する削除行
        deletedBlocks.push({
          baseStart: block.originalLineNumberStart,
          baseCount: block.originalLinesCount,
          // modified 側の挿入位置: modifiedLineNumberStart の直前
          beforeModifiedLine: block.modifiedLineNumberStart,
        });
      } else if (ct === 3) {
        // Edit: base 側の行が削除され、modified 側の行が追加された
        for (let i = 0; i < block.modifiedLinesCount; i++) {
          modifiedLineMap.set(block.modifiedLineNumberStart + i, 'edit-add');
        }
        deletedBlocks.push({
          baseStart: block.originalLineNumberStart,
          baseCount: block.originalLinesCount,
          beforeModifiedLine: block.modifiedLineNumberStart,
        });
      }
    }

    // コメント対象範囲 + コンテキスト行の範囲を計算（modified 側基準）
    const from = Math.max(1, startLine - contextLines);
    const to = Math.min(modLines.length, endLine + contextLines);

    // deletedBlocks を beforeModifiedLine でグループ化し O(1) ルックアップに改善
    // 旧: 毎行で全 deletedBlocks を線形走査 → O(modLines × deletedBlocks)
    // 新: Map ルックアップ → O(modLines)
    const deletedBlockMap = new Map();
    for (const db of deletedBlocks) {
      if (!deletedBlockMap.has(db.beforeModifiedLine)) {
        deletedBlockMap.set(db.beforeModifiedLine, []);
      }
      deletedBlockMap.get(db.beforeModifiedLine).push(db);
    }

    const result = [];
    // 出力済み db を追跡する Set。以前は `db.baseCount = 0` で入力オブジェクトを
    // 破壊的に書き換えていたが、副作用が外から見えないのでローカル状態に分離。
    const outputtedDbs = new Set();

    for (let modLine = from; modLine <= to; modLine++) {
      // この行の直前に挿入すべき削除行があるか確認（Map で O(1) ルックアップ）
      const dbs = deletedBlockMap.get(modLine);
      if (dbs) {
        for (const db of dbs) {
          if (outputtedDbs.has(db) || db.baseCount <= 0) continue;
          outputtedDbs.add(db);
          for (let i = 0; i < db.baseCount; i++) {
            const baseLine = db.baseStart + i;
            result.push({
              prefix: '-',
              lineNum: String(baseLine),
              code: baseLines[baseLine - 1] ?? '',
            });
          }
        }
      }

      const changeType = modifiedLineMap.get(modLine);
      if (changeType === 'add' || changeType === 'edit-add') {
        result.push({
          prefix: '+',
          lineNum: String(modLine),
          code: modLines[modLine - 1] ?? '',
        });
      } else {
        // 変更なしのコンテキスト行
        result.push({
          prefix: ' ',
          lineNum: String(modLine),
          code: modLines[modLine - 1] ?? '',
        });
      }
    }

    return result;
  }

  /**
   * 基点側の行番号（左側のコメント）を中心にした diff を生成する
   * @param {Array} lineDiffBlocks - FileDiffs API の lineDiffBlocks
   * @param {string} baseContent - 基点側のファイル内容
   * @param {string|null} modifiedContent - 変更側のファイル内容（削除されたファイルは null）
   * @param {number} startLine - コメント対象の開始行番号（基点側, 1-based）
   * @param {number} endLine - コメント対象の終了行番号（基点側, 1-based）
   * @param {number} [contextLines=3] - 前後に含めるコンテキスト行数
   * @returns {Array<{prefix: string, lineNum: string, code: string}>}
   */
  function _buildBaseSideDiff(lineDiffBlocks, baseContent, modifiedContent, startLine, endLine, contextLines = 3) {
    const baseLines = baseContent.split(/\r?\n/);
    const modLines = modifiedContent?.split(/\r?\n/);
    const from = Math.max(1, startLine - contextLines);
    const to = Math.min(baseLines.length, endLine + contextLines);
    const result = [];
    for (let baseLine = from; baseLine <= to; baseLine++) {
      const block = lineDiffBlocks.find((b) =>
        (b.changeType === 2 || b.changeType === 3) &&
        baseLine >= b.originalLineNumberStart &&
        baseLine < b.originalLineNumberStart + b.originalLinesCount
      );
      result.push({ prefix: block ? '-' : ' ', lineNum: String(baseLine), code: baseLines[baseLine - 1] });
      // 編集ブロックの最終行の直後に、置き換え後の行を続ける
      if (block?.changeType === 3 && modLines &&
          baseLine === block.originalLineNumberStart + block.originalLinesCount - 1) {
        for (let i = 0; i < block.modifiedLinesCount; i++) {
          const modLine = block.modifiedLineNumberStart + i;
          result.push({ prefix: '+', lineNum: String(modLine), code: modLines[modLine - 1] ?? '' });
        }
      }
    }
    return result;
  }

  /**
   * FileDiffs API + Items API を使って API スレッドに +/- 付き差分コードを補完する
   *
   * _enrichWithDomContext で既に diffLines が設定済みのスレッドはスキップし、
   * 残りのスレッドについて:
   *   1. iterations API で sourceCommitId / targetCommitId を取得
   *   2. FileDiffs API で lineDiffBlocks（行レベル変更情報）を取得
   *   3. Items API で base / modified 両方のファイル内容を取得
   *   4. _buildDiffWithBlocks で +/- prefix 付き diff を生成
   * FileDiffs API が失敗した場合は _extractLinesAroundTarget（全行 prefix=' '）にフォールバック。
   *
   * @param {Array<Array>} apiThreads - 処理済みスレッド配列
   * @param {Array} rawApiThreads - API 生スレッドデータ（threadContext 等を持つ）
   * @param {{ baseUrl: string, repo: string, prId: string }} urlInfo
   */
  async function _enrichWithItemsApi(apiThreads, rawApiThreads, urlInfo, preloadedIterationMap) {
    // 1. イテレーション一覧を取得（事前取得済みがあればそれを使って +1 RTT を節約）
    let iterationMap = preloadedIterationMap;
    if (!iterationMap) {
      try {
        iterationMap = await _fetchIterations(urlInfo);
      } catch {
        console.warn('[ReviewForMD] イテレーション取得失敗、Items API 補完をスキップ');
        return;
      }
    }
    // iterationMap が空 Map の場合: fetch は成功したが PR にイテレーションが存在しない。
    // null と区別するため、このケースはスキップではなくデバッグログを出して続行判断する。
    // （null = fetch 未実施 or 失敗 / Map(0) = fetch 成功・データなし）
    if (iterationMap.size === 0) {
      console.debug('[ReviewForMD] イテレーションが 0 件のため Items API 補完をスキップ');
      return;
    }

    // 2. フェッチ対象を収集（filePath + sourceCommitId + baseCommitId で重複排除）
    const fetchTasks = new Map(); // "filePath\0sourceCommitId\0baseCommitId" → { filePath, sourceCommitId, baseCommitId, entries }

    apiThreads.forEach((thread, idx) => {
      if (!thread || thread.length === 0) return;
      const first = thread[0];
      // DOM 補完で既に diffLines 取得済み → スキップ
      if (first.diffContext?.diffLines?.length > 0) return;
      // ファイルパスなし（全体コメント等）→ スキップ
      if (!first.filePath) return;

      const rawThread = rawApiThreads[idx];
      if (!rawThread) return;
      const iterCtx = rawThread.pullRequestThreadContext?.iterationContext;
      const iterationId = iterCtx?.secondComparingIteration;
      if (!iterationId) return;

      const iterInfo = iterationMap.get(iterationId);
      if (!iterInfo) return;

      // API の threadContext.filePath を使用（DOM の filePath は短縮形の場合がある）
      const apiFilePath = rawThread.threadContext?.filePath || first.filePath;
      // 右側のコメントは共通コミット基点。左側だけで比較元が別イテレーションなら、その source が基点
      const tc = rawThread.threadContext;
      const firstId = iterCtx.firstComparingIteration;
      let baseCommitId = iterInfo.commonCommitId;
      if (!tc?.rightFileStart && tc?.leftFileStart && firstId && firstId !== iterationId) {
        baseCommitId = iterationMap.get(firstId)?.sourceCommitId || baseCommitId;
      }
      const key = `${apiFilePath}\0${iterInfo.sourceCommitId}\0${baseCommitId}`;
      if (!fetchTasks.has(key)) {
        fetchTasks.set(key, {
          filePath: apiFilePath,
          sourceCommitId: iterInfo.sourceCommitId,
          baseCommitId,
          entries: [],
        });
      }
      fetchTasks.get(key).entries.push({ idx, rawThread });
    });

    if (fetchTasks.size === 0) return;

    // 3. FileDiffs + Items API を並列取得（同時6件ずつ）
    const CONCURRENCY = 6;
    const tasks = Array.from(fetchTasks.values());
    for (let i = 0; i < tasks.length; i += CONCURRENCY) {
      const batch = tasks.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async (task) => {
          // modified / base / FileDiffs を全て並列取得
          const fetches = [
            _fetchFileContent(urlInfo, task.filePath, task.sourceCommitId),
          ];
          if (task.baseCommitId) {
            fetches.push(
              _fetchFileContent(urlInfo, task.filePath, task.baseCommitId),
              _fetchFileDiffs(urlInfo, task.filePath, task.baseCommitId, task.sourceCommitId),
            );
          }
          const [modifiedContent, baseContent = null, lineDiffBlocks = null] = await Promise.all(fetches);

          // 4. 取得直後に各スレッドの差分を生成する。
          // 全文はこのタスク内だけに保持し、後続バッチへ持ち越さない。
          task.entries.forEach(({ idx, rawThread }) => {
            const first = apiThreads[idx][0];
            const tc = rawThread.threadContext;
            if (!tc) return;

            const startLine = tc.rightFileStart?.line || tc.leftFileStart?.line;
            const endLine = tc.rightFileEnd?.line || tc.leftFileEnd?.line || startLine;
            if (!startLine) return;

            let diffLines = [];
            if (!tc.rightFileStart) {
              // 左側（削除行）の行番号は基点側のもの
              if (baseContent) {
                diffLines = lineDiffBlocks
                  ? _buildBaseSideDiff(lineDiffBlocks, baseContent, modifiedContent, startLine, endLine)
                  : _extractLinesAroundTarget(baseContent, startLine, endLine);
              }
            } else if (modifiedContent) { // ファイル削除/移動 → lineRange のみ保持
              diffLines = lineDiffBlocks && baseContent
                ? _buildDiffWithBlocks(lineDiffBlocks, baseContent, modifiedContent, startLine, endLine)
                : _extractLinesAroundTarget(modifiedContent, startLine, endLine);
            }
            if (diffLines.length === 0) return;

            if (!first.diffContext) {
              first.diffContext = { lineRange: _formatLineRange(startLine, endLine), diffLines };
            } else {
              first.diffContext.diffLines = diffLines;
            }
          });
        })
      );
    }
  }

  /**
   * comment-file-header 内の diff コンテキスト（行番号・ソースコード）を抽出する
   *
   * DevOps では "View original diff" / "View latest diff" の切り替えにより
   * SPAN[0] の .screen-reader-only テキストが変化する：
   *   - latest diff 表示時: "Commented 15 16" / "12 13" （旧行番号 新行番号）
   *   - original diff 表示時: "Commented 15" / "13" （旧行番号のみ）
   * 常に旧行番号（= コメントが付いた時点での行番号）を使うため、
   * テキスト内の最初の数値トークンだけを取り出す。
   * SPAN[1] は常に空なので使用しない。
   *
   * @param {Element} fileHeader - .comment-file-header 要素
   * @returns {{ lineRange: string, diffLines: Array<{prefix: string, lineNum: string, code: string}> }|undefined}
   */
  function _extractDiffContext(fileHeader) {
    if (!fileHeader) return undefined;

    const diffContainer = fileHeader.querySelector('.comment-file-diff-container');
    if (!diffContainer) return undefined;

    const rows = diffContainer.querySelectorAll('.repos-diff-contents-row');
    if (rows.length === 0) return undefined;

    const diffLines = [];
    let firstLineNum = '';
    let lastLineNum = '';
    const commentedNums = [];
    let ambiguous = false;

    rows.forEach((row) => {
      const spans = row.children;
      if (spans.length < 2) return;

      // 行番号: 最初の SPAN 内の .screen-reader-only テキストから数値を取得
      // latest diff時: "Commented 15 16" / "12 13" → 最初の数値 = 旧行番号
      // original diff時: "Commented 15" / "13" → 最初の数値 = 旧行番号
      const srEl = spans[0].querySelector('.screen-reader-only');
      const srText = srEl ? srEl.textContent.trim() : '';
      const numTokens = srText.match(/\d+/g) || [];
      const lineNum = numTokens[0] || '';

      // コード内容: .repos-line-content を持つ SPAN を探す（2 SPAN / 3 SPAN 両対応）
      let contentSpan = null;
      for (let i = spans.length - 1; i >= 1; i--) {
        const cls = typeof spans[i].className === 'string' ? spans[i].className : '';
        if (cls.includes('repos-line-content')) { contentSpan = spans[i]; break; }
      }
      if (!contentSpan) contentSpan = spans[spans.length - 1]; // フォールバック: 最後の SPAN

      const contentCls = typeof contentSpan.className === 'string' ? contentSpan.className : '';
      const isAdded = contentCls.includes('added');
      const isRemoved = contentCls.includes('removed');
      const prefix = isAdded ? '+' : isRemoved ? '-' : ' ';

      let code = '';
      for (const child of contentSpan.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) {
          code += child.textContent;
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          const cls = typeof child.className === 'string' ? child.className : '';
          if (!cls.includes('screen-reader-only')) {
            code += child.textContent;
          }
        }
      }

      diffLines.push({ prefix, lineNum, code: code.trimEnd() });

      // 行範囲の計算用
      if (lineNum && !firstLineNum) firstLineNum = lineNum;
      if (lineNum) lastLineNum = lineNum;

      // コメント行には "Commented" が付く。旧新の番号が食い違う行はどちらか決められない
      if (lineNum && /\bCommented\b/i.test(srText)) {
        commentedNums.push(lineNum);
        if (numTokens.some((n) => n !== lineNum)) ambiguous = true;
      }
    });

    if (diffLines.length === 0) return undefined;

    const shownRange = _formatLineRange(firstLineNum, lastLineNum);
    const lineRange = commentedNums.length > 0 && !ambiguous
      ? _formatLineRange(commentedNums[0], commentedNums[commentedNums.length - 1])
      : shownRange;
    return { lineRange, shownRange, diffLines };
  }

  /**
   * API スレッドに DOM の diffContext（差分コード）を補完する
   *
   * API レスポンスには差分コードが含まれないため（lineRange のみ）、
   * DOM から取得した diffContext で補完する。
   * 同一ファイルに複数スレッドがある場合を考慮し、
   * filePath + lineRange の複合キーで対応する DOM スレッドを特定する。
   *
   * @param {Array<Array>} apiThreads - API から取得したスレッド配列
   */
  function _enrichWithDomContext(apiThreads) {
    const domThreadEls = document.querySelectorAll('.repos-discussion-thread');
    if (domThreadEls.length === 0) return;

    // DOM スレッドから複合キー(filePath + lineRange) → diffContext のマップを構築
    const compositeMap = new Map();  // "filePath\0lineRange" → diffContext
    domThreadEls.forEach((threadEl) => {
      const prevSibling = threadEl.previousElementSibling;
      if (!prevSibling || !prevSibling.classList.contains('comment-file-header')) return;

      const linkEl = prevSibling.querySelector('.comment-file-header-link');
      const pathEl = prevSibling.querySelector('.secondary-text');
      const filePath = (linkEl || pathEl)?.textContent.trim();
      if (!filePath) return;

      const diffContext = _extractDiffContext(prevSibling);
      if (!diffContext) return;

      // 複合キー: filePath + lineRange で同一ファイル内の複数スレッドを区別
      // 対象行を絞る前の表示範囲で対応付ける（左右の行番号が混ざる誤対応を増やさない）
      const key = `${filePath}\0${diffContext.shownRange || ''}`;
      if (!compositeMap.has(key)) {
        compositeMap.set(key, diffContext);
      }
    });

    if (compositeMap.size === 0) return;

    // API スレッドの先頭コメントに diffContext を補完
    apiThreads.forEach((thread) => {
      if (!thread || thread.length === 0) return;
      const first = thread[0];
      // filePath がない（全体コメント）、または既に diffLines がある場合はスキップ
      if (!first.filePath || first.diffContext?.diffLines?.length > 0) return;

      // API 側の lineRange を使って複合キーで正確にマッチ
      const apiLineRange = first.diffContext?.lineRange || '';
      const key = `${first.filePath}\0${apiLineRange}`;
      const ctx = apiLineRange ? compositeMap.get(key) : null;
      if (ctx) {
        first.diffContext = { lineRange: apiLineRange, diffLines: ctx.diffLines };
      }
    });
  }

  /**
   * DOM スレッドの中に diffLines が欠落しているインラインコメントがあるか判定
   * @param {Array<Array>} threads
   * @returns {boolean}
   */
  function _hasMissingDiffLines(threads) {
    return threads.some((thread) => {
      if (!thread || thread.length === 0) return false;
      const first = thread[0];
      // filePath があるのに diffLines が無い → diff が欠落している
      return first.filePath && !(first.diffContext?.diffLines?.length > 0);
    });
  }

  /**
   * DOM スレッドに対して API 生データとマッチさせ、Items API で diffLines を補完する
   *
   * DOM パスで取得したスレッドの中に diffLines が欠落しているものがある場合、
   * API から rawApiThreads を取得し、filePath・author・取得済み行範囲で
   * 一意に対応付けられるスレッドだけ Items API 経由で補完する。
   *
   * @param {Array<Array>} domThreads - DOM から取得したスレッド配列
   * @param {{ baseUrl: string, repo: string, prId: string } | null} urlInfo
   */
  async function _enrichDomThreadsViaItemsApi(domThreads, urlInfo) {
    // threads の取得に失敗した後の呼び出しなので、もう一度だけ取得を試す
    const apiData = await fetchViaApi(urlInfo);
    if (!apiData?.threadsOk) return;

    // DOM スレッドと API rawThread をマッチさせる
    // filePath + author + lineRange（行範囲）で対応付け
    // 同一レビュアーが同一ファイルに複数コメントした場合の誤対応を防ぐ
    const matchedThreads = [];    // _enrichWithItemsApi に渡す apiThreads 相当
    const matchedRawThreads = []; // 対応する rawApiThreads

    // API rawThreads を配列で保持（DOM filePath がフルパスでない場合があるため endsWith で比較）
    const rawEntries = []; // { filePath, author, lineRange, raw, used }
    apiData.rawApiThreads.forEach((raw) => {
      const tc = raw.threadContext;
      if (!tc?.filePath) return;
      const firstComment = raw.comments?.find((c) => c.commentType !== 'system' && c.content);
      if (!firstComment) return;
      const author = firstComment.author?.displayName || '';
      // API の threadContext から行範囲を算出（マッチング精度向上用）
      const start = tc.rightFileStart?.line || tc.leftFileStart?.line;
      const end = tc.rightFileEnd?.line || tc.leftFileEnd?.line;
      const lineRange = _formatLineRange(start, end);
      rawEntries.push({ filePath: tc.filePath, author, lineRange, raw, used: false });
    });

    domThreads.forEach((thread) => {
      if (!thread || thread.length === 0) return;
      const first = thread[0];
      // filePath があるのに diffLines が無いスレッドのみ対象
      if (!first.filePath || first.diffContext?.diffLines?.length > 0) return;

      // DOM の filePath は短縮形（ファイル名のみ）の場合がある
      // API の filePath はフルパス（/CooKai/Models/Foo.cs）
      // endsWith で比較し、author + lineRange も一致するものを探す
      const domPath = first.filePath || '';
      const domAuthor = first.author || '';
      const domLineRange = first.diffContext?.lineRange || '';
      const candidates = rawEntries.filter((e) =>
        e.author === domAuthor &&
        (e.filePath === domPath || e.filePath.endsWith('/' + domPath)) &&
        (!domLineRange || e.lineRange === domLineRange)
      );
      // 行範囲欠落や短縮パスで複数候補が残る場合、別スレッドの差分を採用しない。
      // 使用済み候補も曖昧さの判定に含め、処理順による見かけの一意化を防ぐ。
      if (candidates.length !== 1 || candidates[0].used) return;
      const match = candidates[0];

      match.used = true;
      matchedThreads.push(thread);
      matchedRawThreads.push(match.raw);
    });

    if (matchedThreads.length === 0) return;

    try {
      await _enrichWithItemsApi(matchedThreads, matchedRawThreads, apiData.urlInfo);
    } catch (e) {
      console.warn('[ReviewForMD] DOM スレッド Items API 補完で予期しないエラー:', e);
    }
  }

  /**
   * 全データを取得して Markdown を生成する。
   *
   * 設計方針（部分ロード対策 + 重複防止）:
   *   DevOps PR ページは SPA で、Activity / Discussion タブを訪問していないと
   *   一部のスレッドだけ DOM にレンダリング済み・残りは未ロードという「部分ロード」状態が起こりうる。
   *   この状態では DOM だけを信じるとレビューコメントが欠落する（データロス）。
   *   一方、DOM と API を単純マージすると、タイムスタンプやファイルパスのフォーマット差で
   *   重複除去が効かず同じスレッドが2回出力されうる（データ破損）。
   *
   *   そのため:
   *   1. API を最優先採用（DevOps Threads API が PR の完全なスレッド一覧を返す）
   *   2. DOM は「差分コードの補完ソース」と、本文のメンション表示名の維持に使う
   *   3. API 取得に失敗した部分だけ DOM にフォールバックし、警告を付ける
   *
   * @returns {Promise<string>}
   */
  async function extractAll() {
    const pageUrl = location.href;
    const assertCurrentPage = () => {
      if (location.href !== pageUrl) throw new Error(Localizer.t('errorPageSwitchedPr', undefined, 'The PR page changed, so extraction was stopped'));
    };
    const domTitle = getTitle();
    const domBody = getBody();
    let threads = getComments(); // Array<Array<comment>> (DOM 由来)

    // URL を一度だけスナップショットする。
    // fetchViaApi() と _fetchIterations() を並列化した場合、両者が別々に
    // _parseDevOpsUrl() を呼ぶと SPA ナビゲーションで URL が変わった際に
    // 異なる PR を指す urlInfo が混在し、Items API の補完データがズレる（P0#3 URL race）。
    const urlInfo = _parseDevOpsUrl();
    let apiData = null;
    let iterationMapPre = null;
    const [apiResult, iterResult] = await Promise.allSettled([
      fetchViaApi(urlInfo),  // スナップショット済み urlInfo を渡す
      urlInfo ? _fetchIterations(urlInfo) : Promise.resolve(null),
    ]);
    if (apiResult.status === 'fulfilled') {
      apiData = apiResult.value;
    } else {
      console.warn('[ReviewForMD] extractAll: API取得で予期しないエラー:', apiResult.reason);
    }
    // API の URL を切り替えた場合は、切替先で取り直させる
    if (iterResult.status === 'fulfilled' && apiData?.urlInfo === urlInfo) {
      iterationMapPre = iterResult.value;
    }
    assertCurrentPage();

    const prOk = !!apiData?.prOk;
    const threadsOk = !!apiData?.threadsOk;

    if (threadsOk) {
      // API スレッドには diffLines が空のため、DOM から差分コードを補完
      _enrichWithDomContext(apiData.threads);
      // DOM で補完できなかった残りのスレッドを Items API で補完
      try {
        await _enrichWithItemsApi(
          apiData.threads,
          apiData.rawApiThreads,
          apiData.urlInfo,
          iterationMapPre
        );
      } catch (e) {
        console.warn('[ReviewForMD] Items API 補完で予期しないエラー:', e);
      }
      assertCurrentPage();

      // API を採用（DOM とマージしない: タイムスタンプ/パス正規化差で重複が出るため）
      threads = apiData.threads;
    } else if (_hasMissingDiffLines(threads)) {
      // DOM にフォールバックした場合は、欠落した diffLines を Items API で補完
      // （diff コンテナが未ロード（スピナー表示中）のケースをカバー）
      try {
        await _enrichDomThreadsViaItemsApi(threads, apiData?.urlInfo || urlInfo);
      } catch (e) {
        console.warn('[ReviewForMD] DOM diffLines 補完で予期しないエラー:', e);
      }
      assertCurrentPage();
    }

    // 本文の確定
    let body = domBody;
    if (prOk) {
      body = apiData.body;
      // API の生の本文はメンションが ID になるため、表示中の PR と確かめられる場合は DOM を使う
      if (body && new RegExp(`(^|\\D)${apiData.urlInfo.prId}(\\D|$)`).test(document.title)) {
        body = _queryBody(BODY_SELECTORS.slice(0, 2)) || body;
      }
    }

    // 空の成功の拒否
    if (!prOk && !threadsOk && !domTitle && !body && threads.length === 0) {
      throw new Error(Localizer.t('errorDevopsPrFetch', [apiData?.prError || ''], 'Failed to fetch DevOps PR information ($1)'));
    }

    // 警告の付与
    let warning = '';
    if (!prOk && !threadsOk) {
      // l10n-ignore: 生成する Markdown に付与する警告文（生成物の文言は今回の対象外）
      warning = '> ⚠️ PR 情報とレビューコメントの取得に失敗しました。画面に表示されている内容のみを出力しているため、欠けている可能性があります。';
    } else if (!prOk) {
      // l10n-ignore: 生成する Markdown に付与する警告文（生成物の文言は今回の対象外）
      warning = '> ⚠️ PR 情報の取得に失敗しました。タイトルと本文は画面に表示されている内容です。';
    } else if (!threadsOk) {
      // l10n-ignore: 生成する Markdown に付与する警告文（生成物の文言は今回の対象外）
      warning = '> ⚠️ レビューコメントの取得に失敗しました。画面に表示されているコメントのみを出力しているため、欠けている可能性があります。';
    }
    if (warning) body = body ? `${body}\n\n${warning}` : warning;

    // API タイトルを優先（DOM より確実）
    const prNum = getPRNumber();
    let title = domTitle ? `${domTitle} ${prNum}` : prNum || 'Pull Request';
    if (prOk && apiData.title) title = `${apiData.title} ${prNum}`;

    return MarkdownBuilder.buildFullMarkdown({ title: title.trim(), body, threads });
  }

  /**
   * 任意の PR URL から API 経由でデータを取得し Markdown を返す。
   * PR 一覧ページから個別 PR をダウンロードする際に使用。
   * @param {string} prUrl - PR 詳細ページの URL
   * @returns {Promise<{title: string, markdown: string}>}
   */
  async function extractByPrUrl(prUrl) {
    const parsedUrlInfo = _parseDevOpsUrl(prUrl);
    if (!parsedUrlInfo) throw new Error(Localizer.t('errorDevopsUrlParse', [String(prUrl)], 'Could not parse the DevOps PR URL: $1'));

    const apiData = await fetchViaApi(parsedUrlInfo);
    if (!apiData.prOk) {
      throw new Error(Localizer.t('errorDevopsPrFetch', [apiData.prError], 'Failed to fetch DevOps PR information ($1)'));
    }

    const title = apiData.title || 'Pull Request';
    const { body, threads: apiThreads, rawApiThreads, urlInfo } = apiData;

    // Items API で差分コードを補完
    try {
      await _enrichWithItemsApi(apiThreads, rawApiThreads, urlInfo);
    } catch (e) {
      console.warn('[ReviewForMD] extractByPrUrl: Items API 補完エラー:', e);
    }

    const prNum = urlInfo.prId;
    const fullTitle = `${title} #${prNum}`;
    // スレッド取得失敗時は Markdown に警告セクションを付与してユーザーに伝える
    const warningNote = !apiData.threadsOk
      // l10n-ignore: 生成する Markdown に付与する警告文（生成物の文言は今回の対象外）
      ? '\n\n> ⚠️ レビューコメントの取得に失敗しました。PR ページを直接開いてダウンロードしてください。'
      : '';
    const markdown = MarkdownBuilder.buildFullMarkdown({
      title: fullTitle.trim(),
      body: body + warningNote,
      threads: apiThreads,
    });

    return { title, markdown };
  }

  return {
    getTitle,
    getPRNumber,
    getBody,
    getComments,
    extractAll,
    fetchViaApi,
    extractByPrUrl,
  };
})();
