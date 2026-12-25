/**
 * UI ボタン注入 + popup アクション実行モジュール
 *
 * 設計（popup 集約）:
 *   - PR 詳細 / SharePoint / Teams の「ページ埋め込みボタン」は廃止。
 *     これらのアクションは popup から実行される（UI = popup、実行係 = runAction）。
 *   - PR 一覧ページの各行ダウンロードボタンのみページ側に残す
 *     （“どの行か”が文脈依存で popup に移せないため）。
 *   - popup への状態提供は getStatus()、アクション実行は runAction() が担う。
 *     content_script.js の rfmd:status / rfmd:extract ハンドラから呼ばれる。
 */
var ButtonInjector = ButtonInjector || (() => {
  const CHECK_ICON_SVG = `<svg class="rfmd-btn-icon" viewBox="0 0 16 16" fill="currentColor"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/></svg>`;
  const DOWNLOAD_ICON_SVG = `<svg class="rfmd-btn-icon" viewBox="0 0 16 16" fill="currentColor"><path d="M2.75 14A1.75 1.75 0 0 1 1 12.25v-2.5a.75.75 0 0 1 1.5 0v2.5c0 .138.112.25.25.25h10.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 13.25 14Z"/><path d="M7.25 7.689V2a.75.75 0 0 1 1.5 0v5.689l1.97-1.969a.749.749 0 1 1 1.06 1.06l-3.25 3.25a.749.749 0 0 1-1.06 0L4.22 6.78a.749.749 0 1 1 1.06-1.06Z"/></svg>`;

  /** ダウンロードボタンのラベルテキスト（アイコンは別途 DOM 構築）。表示時の選択言語で引く。 */
  const _downloadText = () => Localizer.t('buttonDownloadMd', undefined, 'Download as MD');

  /** フィードバックアニメーション表示時間 (ms)。 */
  const FEEDBACK_DURATION_MS = 1500;

  /**
   * 静的な SVG 文字列を DOM 要素として構築する。
   * innerHTML 代入を避けることで Firefox AMO の UNSAFE_VAR_ASSIGNMENT lint 警告を回避する
   * （SVG はコード内の固定文字列で外部入力ではないが、AMO は static analysis なので回避する）。
   * パース失敗時は null。
   */
  function _buildSvg(svgString) {
    try {
      const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
      const el = doc.documentElement;
      if (el && el.nodeName.toLowerCase() === 'svg') {
        return document.importNode(el, true);
      }
    } catch { /* フォールバック: null */ }
    return null;
  }

  /** ボタン内容を「アイコン + テキスト」で DOM 構築する（innerHTML 不使用）。 */
  function _setButtonContent(btn, svgString, text) {
    btn.replaceChildren();
    if (svgString) {
      const svg = _buildSvg(svgString);
      if (svg) btn.appendChild(svg);
    }
    if (text) btn.appendChild(document.createTextNode(text));
  }

  /**
   * 一覧行ボタンのダウンロード完了フィードバック表示。
   * busy フラグは呼び出し側で既に '1' に立てられている前提。
   */
  function _showFeedback(btn, success) {
    if (btn._rfmdTimer) {
      clearTimeout(btn._rfmdTimer);
      btn._rfmdTimer = null;
    }

    const cls = success ? 'rfmd-btn--success' : 'rfmd-btn--error';
    const text = success
      ? Localizer.t('listFeedbackDownloadDone', undefined, 'Download complete')
      : Localizer.t('listFeedbackDownloadFailed', undefined, 'Download failed');

    btn.classList.add(cls);
    _setButtonContent(btn, success ? CHECK_ICON_SVG : null, text);
    btn.setAttribute('aria-label', `${btn.title}: ${text}`);
    _resultStatus().textContent = `${btn.title}: ${text}`;

    btn._rfmdTimer = setTimeout(() => {
      // 一時的に DOM から外れていても、再接続後に押せるよう必ず戻す
      btn.classList.remove(cls);
      // 生成時に保持した元のアイコン/テキストで復元する
      _setButtonContent(btn, btn._rfmdIcon, btn._rfmdText);
      btn.setAttribute('aria-label', btn.title);
      btn.dataset.rfmdBusy = '0';
      btn._rfmdTimer = null;
    }, FEEDBACK_DURATION_MS);
  }

  /** 見た目と独立して、一覧操作の結果を支援技術へ通知する。 */
  function _resultStatus() {
    let status = document.querySelector('[data-rfmd-status]');
    if (!status) {
      status = document.createElement('div');
      status.setAttribute('data-rfmd-status', '');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      status.setAttribute('aria-atomic', 'true');
      status.style.cssText = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0';
      document.body.appendChild(status);
    }
    // 表示言語は切り替わるため、呼ぶたびに合わせる
    if (Localizer.code) status.lang = Localizer.toTag(Localizer.code);
    else status.removeAttribute('lang');
    return status;
  }

  /**
   * ボタン生成ファクトリ（現状の利用箇所は一覧ページの行ボタンのみ）。
   * extractFn が返す { title, markdown } を {title}.md として保存する。
   * @returns {HTMLButtonElement}
   */
  function _createButton({ className, dataRfmd, iconSvg, text, title, extractFn }) {
    _resultStatus(); // 操作より前に通知領域を接続しておく。
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.setAttribute('data-rfmd', dataRfmd);
    btn.setAttribute('aria-label', title);
    // 表示言語を要素の lang に付ける。ホストページは英語などの lang のままなので、付けないと
    // zh・ko の文言が別言語（日本語など）向けの字形・フォントで描かれてしまう。自動（null）は付けない。
    if (Localizer.code) btn.lang = Localizer.toTag(Localizer.code);
    // フィードバック後の復元用に元のアイコン/テキストを保持してから内容を構築する
    btn._rfmdIcon = iconSvg;
    btn._rfmdText = text;
    _setButtonContent(btn, iconSvg, text);
    btn.dataset.rfmdBusy = '0';
    btn.title = title;

    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.dataset.rfmdBusy === '1') return;
      // 即座に busy 状態にして並行クリックを防止 (single-flight)
      btn.dataset.rfmdBusy = '1';
      _resultStatus().textContent = '';
      try {
        const result = await Promise.resolve(extractFn());
        const filename = _sanitizeFilename(result.title) + '.md';
        _showFeedback(btn, RfmdClipboard.download(result.markdown, filename));
      } catch (err) {
        console.error('[ReviewForMD]', err);
        _showFeedback(btn, false);
      }
    });

    return btn;
  }

  /**
   * サイトタイプに対応する Extractor を返す。
   * content_scripts はサイト別に分割されているため、現在のページで未ロードの
   * extractor は `typeof ... === 'undefined'` になる。typeof ガードで安全化する。
   */
  function _getExtractor(siteType) {
    if (siteType === SiteDetector.SiteType.GITHUB) {
      return typeof GitHubExtractor !== 'undefined' ? GitHubExtractor : null;
    }
    if (siteType === SiteDetector.SiteType.AZURE_DEVOPS) {
      return typeof DevOpsExtractor !== 'undefined' ? DevOpsExtractor : null;
    }
    if (siteType === SiteDetector.SiteType.AWS_CODECOMMIT) {
      return typeof CodeCommitExtractor !== 'undefined' ? CodeCommitExtractor : null;
    }
    if (siteType === SiteDetector.SiteType.SHAREPOINT_TEAMS) {
      return typeof SharePointExtractor !== 'undefined' ? SharePointExtractor : null;
    }
    if (siteType === SiteDetector.SiteType.TEAMS_CHAT) {
      return typeof TeamsExtractor !== 'undefined' ? TeamsExtractor : null;
    }
    return null;
  }

  /**
   * ファイル名として使えない文字を除去する。
   * 制御文字 / RTL override / FS 禁止文字 / 先頭末尾ドット / Windows 予約名 / 長大文字列を無害化。
   */
  function _sanitizeFilename(name) {
    if (typeof name !== 'string') return 'pullrequest';
    let s = name.normalize('NFKC');
    s = s
      .replace(/[\x00-\x1f\x7f]/g, '')
      .replace(/[‎‏‪-‮⁦-⁩]/g, '')
      .replace(/[﻿ ]/g, '')
      .replace(/[\\/:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\.+|\.+$/g, '')
      .trim();
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\..*)?$/i.test(s)) {
      s = '_' + s;
    }
    // 上限位置がサロゲートペアの途中なら、その文字ごと落とす
    if (s.length > 200) s = s.slice(0, 200).replace(/[\uD800-\uDBFF]$/, '').trim();
    return s || 'pullrequest';
  }

  /**
   * 外部サーバー由来のファイル名を安全化する（拡張子を分離して sanitize）。
   * @param {string} raw - サーバー由来の filename
   * @param {string} fallbackExt - raw が拡張子を持たないときに付与する拡張子（".vtt" 等）
   */
  function _sanitizeDownloadFilename(raw, fallbackExt = '') {
    const s = typeof raw === 'string' ? raw : '';
    const noPath = s.replace(/\\/g, '/').split('/').pop() || '';
    const dotIdx = noPath.lastIndexOf('.');
    const base = dotIdx > 0 ? noPath.slice(0, dotIdx) : noPath;
    let ext = dotIdx > 0 ? noPath.slice(dotIdx) : '';
    ext = ext.replace(/[\x00-\x1f\x7f\\/:*?"<>|‎‏‪-‮⁦-⁩]/g, '');
    if (!/^\.[A-Za-z0-9._-]{1,12}$/.test(ext)) ext = fallbackExt || '';
    return _sanitizeFilename(base) + ext;
  }

  /* ── PR 一覧ページ用ボタン注入（ページ側に残す唯一の埋め込み）─────── */

  /** GitHub の一覧行が指す PR の URL。PR として読めなければ空文字。 */
  function _githubRowPrUrl(row) {
    const link =
      row.querySelector('a[data-hovercard-type="pull_request"]') ||
      row.querySelector('a[id^="issue_"]') ||
      row.querySelector('a[href*="/pull/"]');
    const url = link?.href || '';
    return /\/pull\/\d+/.test(url) ? url : '';
  }

  /** DevOps の一覧行が指す PR の URL。PR として読めなければ空文字。 */
  function _devOpsRowPrUrl(row) {
    const url = row.href || '';
    return /\/pullrequest\/\d+/i.test(url) ? url : '';
  }

  /** 行は SPA で再利用されるため、URL は注入時でなくクリック時に読む。 */
  function _extractRow(row, readUrl, extractor) {
    const url = readUrl(row);
    if (!url) throw new Error('Could not read the PR URL from the list row');
    return extractor.extractByPrUrl(url);
  }

  /**
   * 行に自分で生成したボタンがあるか。
   * DOM の複製（ページキャッシュの復元など）はリスナーを持たないので取り除く。
   */
  function _hasOwnButton(row) {
    let found = false;
    row.querySelectorAll('[data-rfmd="list-dl"]').forEach((el) => {
      if (el._rfmdText !== undefined) found = true;
      else (el.closest('.rfmd-list-btn-wrap') || el).remove();
    });
    return found;
  }

  function _injectGitHubList() {
    if (typeof GitHubExtractor === 'undefined') return;
    // 末尾は React 版の一覧。行に目印の属性が無いため、題名リンクから行を特定する。
    const prRows = document.querySelectorAll(
      '.js-issue-row, [data-testid="list-view-item"], li:has(a[data-testid="listitem-title-link"])'
    );

    prRows.forEach((row) => {
      if (_hasOwnButton(row)) return;
      if (!_githubRowPrUrl(row)) return;

      const btn = _createButton({
        className: 'rfmd-btn rfmd-btn--sm',
        dataRfmd: 'list-dl',
        iconSvg: DOWNLOAD_ICON_SVG,
        text: _downloadText(),
        title: Localizer.t('listButtonTitle', undefined, 'Download this PR as a Markdown file'),
        extractFn: () => _extractRow(row, _githubRowPrUrl, GitHubExtractor),
      });

      const wrap = document.createElement('span');
      wrap.className = 'rfmd-list-btn-wrap';
      wrap.appendChild(btn);

      const contentArea = row.querySelector('.flex-auto.min-width-0') ||
        row.querySelector('.d-flex.mt-1') ||
        row.querySelector('[data-listview-item-title-container]') || row;
      contentArea.appendChild(wrap);
    });
  }

  function _injectDevOpsList() {
    if (typeof DevOpsExtractor === 'undefined') return;
    const prRows = document.querySelectorAll('a.bolt-table-row, a.bolt-list-row');

    prRows.forEach((row) => {
      if (!_devOpsRowPrUrl(row)) return;
      if (_hasOwnButton(row)) return;

      const btn = _createButton({
        className: 'rfmd-btn rfmd-btn--sm',
        dataRfmd: 'list-dl',
        iconSvg: DOWNLOAD_ICON_SVG,
        text: _downloadText(),
        title: Localizer.t('listButtonTitle', undefined, 'Download this PR as a Markdown file'),
        extractFn: () => _extractRow(row, _devOpsRowPrUrl, DevOpsExtractor),
      });

      const wrap = document.createElement('span');
      wrap.className = 'rfmd-list-btn-wrap';
      wrap.appendChild(btn);

      const cellContent = row.querySelector('.bolt-table-cell-content.flex-column') ||
        row.querySelector('.bolt-table-two-line-cell .bolt-table-cell-content');
      if (cellContent) {
        cellContent.appendChild(wrap);
      } else {
        const titleCell = row.querySelector('.bolt-table-two-line-cell') ||
          row.querySelector('td:nth-child(3)');
        if (titleCell) {
          titleCell.appendChild(wrap);
        } else {
          row.appendChild(wrap);
        }
      }
    });
  }

  /* ── popup 向け: 現在ページの状態を返す ───────────────────────── */

  /**
   * 現在ページのサイト種別・ページ種別・利用可否・タイトルを返す。
   * popup が rfmd:status で取得し、サイトに合うボタンを描画するのに使う。
   * @returns {Promise<{siteType:string, pageType:('detail'|'list'|null), available:boolean, title:string}>}
   */
  async function getStatus() {
    let siteType = SiteDetector.detect();
    let pageType = 'detail';
    if (siteType === SiteDetector.SiteType.UNKNOWN) {
      siteType = SiteDetector.detectList();
      pageType = 'list';
    }
    if (siteType === SiteDetector.SiteType.UNKNOWN) {
      return { siteType: SiteDetector.SiteType.UNKNOWN, pageType: null, available: false, title: '' };
    }

    let available = true;
    let title = '';
    let reason = ''; // 利用不可の理由（401/network/no-transcript 等）を popup へ伝える

    if (pageType === 'detail') {
      const extractor = _getExtractor(siteType);
      if (!extractor) {
        available = false;
      } else {
        // SharePoint / Teams は実コンテンツの有無を確認（GitHub/DevOps は常に true）
        if (typeof extractor.checkAvailability === 'function') {
          try {
            const r = await extractor.checkAvailability();
            available = !!(r && r.available);
            if (!available && r && r.reason) reason = r.reason;
          } catch (e) {
            available = false;
            reason = `error: ${e?.message || e}`;
          }
        }
        if (available && typeof extractor.getTitle === 'function') {
          try {
            title = extractor.getTitle() || '';
          } catch {
            title = '';
          }
        }
      }
    }

    if (!title) {
      title = (document.title || '').trim();
    }

    return { siteType, pageType, available, title, reason };
  }

  /* ── popup 向け: アクション実行（抽出 + ダウンロード/コピー）──────── */

  let _actionGeneration = 0;

  /**
   * popup から依頼されたアクションを実行する。
   *   mode='download' → このページ側で保存し {ok} を返す
   *   mode='copy'     → 文字列を {ok, text} で返す（クリップボード書き込みは popup 側）
   *   ※ teams-md は例外: 長時間処理のためページ側オーバーレイで完結させ、{ok, started} を即返す
   * @param {{kind:('pr'|'vtt'|'teams-md'), mode:('download'|'copy'), monthsAgo?:number}} req
   * @returns {Promise<{ok:boolean, text?:string, started?:boolean, error?:string}>}
   */
  async function runAction({ kind, mode, monthsAgo }) {
    const startHref = location.href;
    const generation = _actionGeneration;
    let pageExtractor = null;
    const requireSamePage = () => {
      // 抽出自体が URL を変えるサイトは、Extractor が同一ページかを判断する
      const samePage = pageExtractor?.isSamePage?.(startHref, location.href) ?? (startHref === location.href);
      if (!samePage || generation !== _actionGeneration) {
        throw new Error(Localizer.t('errorPageSwitchedAction', undefined, 'The page changed during extraction. Run it again on the current page.'));
      }
    };
    try {
      if (kind === 'pr') {
        // 現在の PR ページ（GitHub or Azure DevOps）を判定して抽出
        const siteType = SiteDetector.detect();
        const extractor = _getExtractor(siteType);
        if (!extractor) return { ok: false, error: Localizer.t('errorExtractorPr', undefined, 'The extractor for this PR page was not found') };
        pageExtractor = extractor;
        const title = extractor.getTitle();
        const markdown = await extractor.extractAll();
        requireSamePage();
        if (mode === 'copy') return { ok: true, text: markdown };
        const ok = RfmdClipboard.download(markdown, _sanitizeFilename(title) + '.md');
        return ok ? { ok: true } : { ok: false, error: Localizer.t('errorDownloadFailed', undefined, 'Download failed') };
      }

      if (kind === 'vtt') {
        const extractor = _getExtractor(SiteDetector.SiteType.SHAREPOINT_TEAMS);
        if (!extractor) return { ok: false, error: Localizer.t('errorExtractorSharepoint', undefined, 'The SharePoint extractor was not found') };
        const { text, filename } = await extractor.downloadTranscript();
        requireSamePage();
        if (mode === 'copy') return { ok: true, text };
        const ok = RfmdClipboard.download(
          text,
          _sanitizeDownloadFilename(filename, '.vtt'),
          'text/vtt;charset=utf-8'
        );
        return ok ? { ok: true } : { ok: false, error: Localizer.t('errorDownloadFailed', undefined, 'Download failed') };
      }

      if (kind === 'teams-md') {
        const extractor = _getExtractor(SiteDetector.SiteType.TEAMS_CHAT);
        if (!extractor || typeof extractor.startCollection !== 'function') {
          return { ok: false, error: Localizer.t('errorExtractorTeams', undefined, 'The Teams extractor was not found') };
        }
        // Teams は全履歴の自動スクロール収集で長時間（数十秒〜数分）かかる。収集・進捗表示・
        // 中止・保存/コピーはページ側オーバーレイで完結させ、ここでは開始だけして即返す
        // （popup を閉じても収集を継続でき、いつでも中止・保存できるようにするため）。
        return extractor.startCollection({ monthsAgo, mode });
      }

      return { ok: false, error: Localizer.t('errorUnknownAction', [kind], 'Unknown action: $1') };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  }

  /* ── 公開 API ─────────────────────────────────── */

  /**
   * SPA 遷移でページを離脱したときのクリーンアップ。
   * 一覧行ボタンのフィードバックタイマーを解除する。
   */
  function cleanup() {
    _actionGeneration++;
    document.querySelector('[data-rfmd-status]')?.remove();
    document.querySelectorAll('[data-rfmd]').forEach((btn) => {
      if (btn._rfmdTimer) {
        clearTimeout(btn._rfmdTimer);
        btn._rfmdTimer = null;
      }
    });
  }

  /**
   * PR 一覧ページにダウンロードボタンを注入する。
   * @param {string} siteType
   */
  function injectList(siteType) {
    if (siteType === SiteDetector.SiteType.GITHUB) {
      _injectGitHubList();
    } else if (siteType === SiteDetector.SiteType.AZURE_DEVOPS) {
      _injectDevOpsList();
    }
  }

  return { injectList, cleanup, getStatus, runAction };
})();
