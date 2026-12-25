/**
 * Markdown 組み立てモジュール
 * 抽出したPRデータを Markdown テキストに変換する。
 */
var MarkdownBuilder = MarkdownBuilder || (() => {
  /* ── HTML → Markdown 変換 ─────────────────────── */

  /**
   * HTML 要素を Markdown テキストに変換する
   * @param {Element|null} el
   * @returns {string}
   */
  function htmlToMarkdown(el) {
    if (!el) return '';
    return collapseBlankLines(_convertNode(el)).trim();
  }

  /**
   * コードフェンスの外にある連続した空行を 1 行にまとめる
   * @param {string} markdown
   * @returns {string}
   */
  function collapseBlankLines(markdown) {
    const lines = [];
    let fence = null;
    for (const line of markdown.split('\n')) {
      // 引用を抜けた時点で、引用内のフェンスも終わる
      if (fence && line.match(/^(?:[ \t]*>)*/)[0].split('>').length - 1 < fence.quote) fence = null;

      if (fence) {
        const close = line.match(/^((?:[ \t]*>)*[ \t]*)(`{3,}|~{3,})[ \t\r]*$/);
        if (close && close[2][0] === fence.marker[0] && close[2].length >= fence.marker.length
          && close[1].length <= fence.column + 3) {
          fence = null;
        }
      } else {
        if (!line.trim() && lines.length > 0 && !lines[lines.length - 1].trim()) continue;
        const open = line.match(/^((?:[ \t]*(?:>|[-+*]|\d{1,9}[.)])[ \t])*[ \t]*)(`{3,}(?=[^`]*$)|~{3,})/);
        if (open) {
          fence = { marker: open[2], column: open[1].length, quote: open[1].split('>').length - 1 };
        }
      }
      lines.push(line);
    }
    return lines.join('\n');
  }

  /** 再帰の最大深度（深くネストした DOM での Stack Overflow 防止） */
  const MAX_CONVERT_DEPTH = 80;

  /**
   * DOM ノードを再帰的に Markdown に変換する
   * @param {Node} node
   * @param {number} [depth=0] - 現在の再帰深度
   * @param {boolean} [insideLink=false] - リンク文字列の中では地の文の角括弧をエスケープする
   * @returns {string}
   */
  function _convertNode(node, depth = 0, insideLink = false) {
    // 再帰深度制限: Stack Overflow を防止し、テキストのみ返す
    if (depth > MAX_CONVERT_DEPTH) {
      return _literalText(node.textContent || '', insideLink);
    }

    // テキストノード
    if (node.nodeType === Node.TEXT_NODE) {
      return _literalText(node.textContent.replace(/\s+/g, ' '), insideLink);
    }

    // 要素ノード以外は無視
    if (node.nodeType !== Node.ELEMENT_NODE) return '';

    const el = /** @type {Element} */ (node);
    const tag = el.tagName.toLowerCase();

    // 非表示要素はスキップ
    if (tag === 'style' || tag === 'script' || tag === 'template') return '';

    // GitHub がライブ DOM にだけ足すコードのコピーボタン。残すと取得 HTML 側と本文がずれ、重複除去できない。
    if (tag === 'clipboard-copy' || el.classList.contains('zeroclipboard-container')) return '';

    if (el.classList.contains('js-suggested-changes-blob')) return _convertSuggestedChange(el);

    // 専用変換は子ノードを自分で読むため、通常走査と重ねない。
    if (tag === 'ul' || tag === 'ol') {
      const list = _convertListItems(el, tag === 'ol', depth, insideLink);
      // 1 以外の番号や空の項目で始まるリストは、空行がないと直前の段落に取り込まれる。
      const before = /^(?:-|1\.) \S/.test(list) ? '\n' : '\n\n';
      return before + list + (_isFollowedByInline(el) ? '\n\n' : '\n');
    }
    if (tag === 'table') {
      return '\n' + _convertTable(el, depth, insideLink) + (_isFollowedByInline(el) ? '\n\n' : '\n');
    }
    if (tag === 'pre') return _convertPre(el);

    if (tag === 'code') {
      // 親が pre ならブロック処理に任せる
      if (el.parentElement && el.parentElement.tagName.toLowerCase() === 'pre') {
        return _convertChildren(el, depth, insideLink);
      }
      const codeText = el.textContent || '';
      if (!codeText.includes('`')) return `\`${codeText}\``;
      const delimiter = _backtickFence(codeText, 1);
      return `${delimiter} ${codeText} ${delimiter}`;
    }

    // 実際にリンクを出力する a の中だけ、地の文をエスケープする。
    const href = tag === 'a' ? (el.getAttribute('href') || '').trim() : '';
    // セキュリティ: 危険なスキーム（javascript: 等）はリンクにせずテキストのみ返す
    const isLink = !!href && href !== '#' && !_isDangerousScheme(href);

    // 子ノードを先に変換（深度・リンク内フラグを伝播）
    const childText = _convertChildren(el, depth, insideLink || isLink);

    switch (tag) {
      // ── 見出し ──
      case 'h1': return `\n# ${childText.trim()}\n`;
      case 'h2': return `\n## ${childText.trim()}\n`;
      case 'h3': return `\n### ${childText.trim()}\n`;
      case 'h4': return `\n#### ${childText.trim()}\n`;
      case 'h5': return `\n##### ${childText.trim()}\n`;
      case 'h6': return `\n###### ${childText.trim()}\n`;

      // ── インライン装飾 ──
      case 'strong':
      case 'b':
        return _wrapInline(childText, '**');
      case 'em':
      case 'i':
        return _wrapInline(childText, '*');
      case 'del':
      case 's':
        return _wrapInline(childText, '~~');

      // ── リンク ──
      case 'a': {
        // バッジ画像のみを含むリンクはスキップ（img/a 以外では呼ばない）
        if (_isCodeReviewAgentBadge(el)) return '';
        const text = childText.trim();
        if (!text) return '';
        if (!isLink) return text;
        // 相対パスを絶対 URL に変換（DOM が baseURI を持つ場合）
        const resolvedHref = _resolveUrl(href, el);
        // 同じテキストならリンクだけ返す（text はエスケープ済みなので URL も揃えて比べる）
        if (text === _sanitizeLinkText(resolvedHref)) return resolvedHref;
        // セキュリティ: 地の文の角括弧は子の変換で、URL の丸括弧はここでエスケープする
        return `[${text}](${_sanitizeLinkUrl(resolvedHref)})`;
      }

      // ── 画像 ──
      case 'video':
      case 'audio': {
        // 埋め込みの再生欄は Markdown に無いため、元ファイルへのリンクにする
        const src = (el.getAttribute('src') || el.querySelector('source')?.getAttribute('src') || '').trim();
        const label = tag === 'video' ? '動画' : '音声'; // l10n-ignore: 生成する Markdown のラベル
        if (!/^https?:/i.test(_resolveUrl(src, el))) return _literalText(`[${label}]`, insideLink);
        if (insideLink) return label;
        return `\n\n[${label}](${_sanitizeLinkUrl(_resolveUrl(src, el))})\n\n`;
      }

      case 'img': {
        // バッジ画像はスキップ（img/a 以外では呼ばない）
        if (_isCodeReviewAgentBadge(el)) return '';
        const alt = el.getAttribute('alt') || '';
        const src = (el.getAttribute('src') || '').trim();
        // 装飾画像のスキップ: 幅/高さが小さい（バッジ等）、または alt も src もない場合
        const w = parseInt(el.getAttribute('width'), 10);
        const h = parseInt(el.getAttribute('height'), 10);
        if ((w > 0 && w <= 1) || (h > 0 && h <= 1)) return '';
        if (!src) return '';
        // セキュリティ: 危険なスキームをブロック（javascript: 等）
        if (_isDangerousScheme(src)) return _literalText(alt ? `[画像: ${alt}]` : '[画像]', insideLink);
        // data-uri は Markdown に含めると巨大になるためプレースホルダーに置換
        if (/^data:/i.test(src)) return _literalText(alt ? `[画像: ${alt}]` : '[画像]', insideLink);
        // 相対パスを絶対 URL に変換
        const resolvedSrc = _resolveUrl(src, el);
        // セキュリティ: ] と ) をエスケープして Markdown インジェクションを防止
        return `![${_sanitizeLinkText(alt)}](${_sanitizeLinkUrl(resolvedSrc)})`;
      }

      // ── リスト ──
      case 'li': {
        // li は _convertListItems から呼ばれるので、単独で来た場合
        return `- ${_indentContinuation(childText.trim(), 2)}\n`;
      }

      // ── ブロック要素 ──
      case 'p':
        return `\n${childText.trim()}\n`;
      case 'br':
        return '\n';
      case 'hr':
        // 直前の文に続けると見出しの下線になるため、空行を挟む。
        return '\n\n---\n';
      case 'blockquote': {
        const quoted = childText.trim().split('\n').map(l => `> ${l}`).join('\n');
        return '\n' + quoted + (_isFollowedByInline(el) ? '\n\n' : '\n');
      }

      // ── 入力 (チェックボックスリスト) ──
      case 'input': {
        if (el.getAttribute('type') === 'checkbox') {
          return _literalText(el.checked ? '[x] ' : '[ ] ', insideLink);
        }
        return '';
      }

      // ── div, span, その他 ──
      default:
        // ブロックレベル要素は前後に改行を入れる
        if (_isBlockElement(tag)) {
          return `\n${childText}\n`;
        }
        return childText;
    }
  }

  /**
   * 子ノードを連結する
   * @param {Element} el
   * @param {number} [depth=0] - 現在の再帰深度
   * @param {boolean} [insideLink=false] - リンク内フラグ
   */
  function _convertChildren(el, depth = 0, insideLink = false) {
    // ループ内 `+=` はループごとに文字列アロケートが起きる。
    // 巨大な diff やコメント (数百ノード) でピークメモリを押し上げるため、
    // 配列 push + 最終 join(0) に統一して O(N + S) 1 回アロケートに揃える。
    const parts = [];
    for (const child of el.childNodes) {
      parts.push(_convertNode(child, depth + 1, insideLink));
    }
    return parts.join('');
  }

  /**
   * pre 要素をコードブロックに変換する
   * @param {Element} el
   * @returns {string}
   */
  function _convertPre(el) {
    const codeEl = el.querySelector('code');
    const raw = codeEl ? (codeEl.textContent || '') : (el.textContent || '');
    // 言語は code のクラス、pre の lang 属性、親のクラス（GitHub の highlight-source-js 等）の順に探す
    const lang = (codeEl?.getAttribute('class') || '').match(/(?:language-|highlight-source-)(\S+)/)?.[1]
      || (el.getAttribute('lang') || '').trim().match(/^[^\s`]+/)?.[0]
      || (el.parentElement?.getAttribute('class') || '').match(/highlight-(?:source|text)-([^\s`]+)/)?.[1]
      || '';
    // コード内に ``` が含まれる場合、固定の ``` ではフェンスが途中で閉じる。
    const fence = _backtickFence(raw, 3);
    return `\n${fence}${lang}\n${raw.trimEnd()}\n${fence}\n`;
  }

  /**
   * 相対 URL を要素の文書基準で絶対 URL にする（解決できなければそのまま返す）。
   * GitHub の添付は約5分で切れる署名付き URL で届くため、期限の無い添付 URL に戻す。
   * @param {string} url
   * @param {Element} el
   * @returns {string}
   */
  function _resolveUrl(url, el) {
    const asset = url.match(/^https:\/\/private-user-images\.githubusercontent\.com\/\d+\/\d+-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.\w+\?jwt=/i);
    if (asset) return `https://github.com/user-attachments/assets/${asset[1]}`;
    if (!url || /^https?:\/\//i.test(url) || !el.baseURI) return url;
    try {
      return new URL(url, el.baseURI).href;
    } catch {
      return url;
    }
  }

  /**
   * GitHub の「Suggested change」を差分のコードブロックにする
   * @param {Element} el
   * @returns {string}
   */
  function _convertSuggestedChange(el) {
    const lines = Array.from(el.querySelectorAll('td.blob-code-deletion, td.blob-code-addition'), (cell) =>
      (cell.classList.contains('blob-code-deletion') ? '-' : '+') +
        cell.textContent.replace(/^\r?\n|\r?\n$/g, ''));
    return formatSuggestion(lines);
  }

  /**
   * 修正案の差分行をラベル付きのコードブロックにする
   * @param {string[]} lines - 先頭に +・-・空白の付いた行
   * @param {string} [filePath]
   * @returns {string}
   */
  function formatSuggestion(lines, filePath) {
    if (lines.length === 0) return '';
    const diff = lines.join('\n');
    const fence = _backtickFence(diff, 3);
    // l10n-ignore: 生成する Markdown のラベル
    const label = filePath ? `**修正案:** \`${filePath}\`` : '**修正案:**';
    return `\n\n${label}\n\n${fence}diff\n${diff}\n${fence}\n\n`;
  }

  /**
   * 中身の最長バックティック連鎖より 1 文字長い区切りを返す
   * @param {string} text
   * @param {number} minLength
   * @returns {string}
   */
  function _backtickFence(text, minLength) {
    let maxTicks = 0;
    for (const m of text.match(/`+/g) || []) if (m.length > maxTicks) maxTicks = m.length;
    return '`'.repeat(Math.max(minLength, maxTicks + 1));
  }

  /**
   * 前後の空白を記号の外へ出して装飾する（空白が内側にあると強調にならない）
   * @param {string} text
   * @param {string} mark
   * @returns {string}
   */
  function _wrapInline(text, mark) {
    const core = text.trim();
    if (!core) return text;
    const start = text.indexOf(core);
    // 末尾の \ が閉じ記号を打ち消さないよう、奇数個なら 1 つ足す。
    const safeCore = core.replace(/\\+$/, (s) => (s.length % 2 ? `${s}\\` : s));
    return text.slice(0, start) + mark + safeCore + mark + text.slice(start + core.length);
  }

  /** 2 行目以降の空でない行を字下げする */
  function _indentContinuation(text, width) {
    return text.replace(/\n(?=[^\n])/g, '\n' + ' '.repeat(width));
  }

  /** リスト・引用・表の直後に地の文が続くか（空行がないとその中に取り込まれる） */
  function _isFollowedByInline(el) {
    // span 等は出力上の区切りにならないので、後続がなければ親の後続を調べる。
    for (let node = el; node; node = node.parentElement) {
      if (node !== el && _BLOCK_OUTPUT_ELEMENTS.has(node.tagName.toLowerCase())) break;
      let next = node.nextSibling;
      while (next && !_hasOutput(next)) next = next.nextSibling;
      if (next) {
        return next.nodeType === Node.TEXT_NODE || !_BLOCK_OUTPUT_ELEMENTS.has(next.tagName.toLowerCase());
      }
    }
    return false;
  }

  function _hasOutput(node) {
    if (node.nodeType === Node.TEXT_NODE) return !!node.textContent.trim();
    return node.nodeType === Node.ELEMENT_NODE && !/^(?:style|script|template)$/i.test(node.tagName);
  }

  /**
   * リストを変換する（字下げなしで返し、入れ子は親の項目が字下げする）
   * @param {Element} listEl - ul/ol 要素
   * @param {boolean} ordered
   * @param {number} [nodeDepth=0] - DOM再帰深度
   * @param {boolean} [insideLink=false]
   * @returns {string}
   */
  function _convertListItems(listEl, ordered, nodeDepth = 0, insideLink = false) {
    if (nodeDepth > MAX_CONVERT_DEPTH) return _literalText(listEl.textContent || '', insideLink);
    const items = [];
    const start = parseInt(listEl.getAttribute('start'), 10);
    let counter = start >= 0 ? start : 1;

    for (const child of listEl.children) {
      const tag = child.tagName.toLowerCase();
      if (tag === 'ul' || tag === 'ol') {
        // li を介さない入れ子は直前の項目の子にする
        const text = _convertListItems(child, tag === 'ol', nodeDepth + 1, insideLink);
        if (items.length === 0) items.push({ marker: '', blocks: [] });
        if (text) items[items.length - 1].blocks.push({ text, isList: true });
        continue;
      }
      if (tag !== 'li') continue;

      // li の直接テキストと入れ子リストを出現順に分ける
      const blocks = [];
      let run = '';
      // li 内の input[type=checkbox] を追跡し重複処理を防ぐ
      let hasCheckbox = false;
      const flush = () => {
        const text = run.trim();
        if (text) blocks.push({ text, isList: false });
        run = '';
      };

      for (const node of child.childNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          const childEl = /** @type {Element} */ (node);
          const childTag = childEl.tagName.toLowerCase();
          if (childTag === 'ul' || childTag === 'ol') {
            flush();
            const text = _convertListItems(childEl, childTag === 'ol', nodeDepth + 2, insideLink);
            if (text) blocks.push({ text, isList: true });
            continue;
          }
          // checkbox は li のプレフィックスとして一度だけ処理
          if (childTag === 'input' && childEl.getAttribute('type') === 'checkbox') {
            if (!hasCheckbox) {
              hasCheckbox = true;
              run += _literalText(childEl.checked ? '[x] ' : '[ ] ', insideLink);
            }
            continue;
          }
        }
        run += _convertNode(node, nodeDepth + 2, insideLink);
      }
      flush();

      items.push({ marker: ordered ? `${counter}.` : '-', blocks });
      counter++;
    }

    return items.map(_formatListItem).join('\n');
  }

  /**
   * @param {{ marker: string, blocks: Array<{ text: string, isList: boolean }> }} item
   * @returns {string}
   */
  function _formatListItem({ marker, blocks }) {
    let body = '';
    let previous = null;
    for (const block of blocks) {
      if (!previous) {
        body = block.isList && marker ? `\n${block.text}` : block.text;
      } else {
        // 後続文は空行がないと入れ子の項目に、番号が 1 以外の入れ子は直前の文に取り込まれる。
        const needsBlank = block.isList
          ? !previous.isList && !/^(?:-|1\.) \S/.test(block.text)
          : previous.isList;
        body += (needsBlank ? '\n\n' : '\n') + block.text;
      }
      previous = block;
    }
    return marker ? `${marker} ${_indentContinuation(body, marker.length + 1)}` : body;
  }

  /**
   * HTML テーブルを Markdown テーブルに変換する
   * thead/tbody/tfoot を考慮し、直接の子 tr のみ処理する（ネストテーブル混入防止）
   * @param {Element} tableEl
   * @param {number} [depth=0]
   * @param {boolean} [insideLink=false]
   * @returns {string}
   */
  function _convertTable(tableEl, depth = 0, insideLink = false) {
    const rows = [];

    // thead → tbody → tfoot の順に直接の子 tr を収集
    // querySelectorAll('tr') だとネストしたテーブルの tr も拾ってしまうため、
    // children を直接走査して1階層のみ処理する
    const sections = [];
    for (const child of tableEl.children) {
      const childTag = child.tagName.toLowerCase();
      if (childTag === 'thead' || childTag === 'tbody' || childTag === 'tfoot') {
        sections.push(child);
      } else if (childTag === 'tr') {
        // thead/tbody/tfoot を使わない直接の tr もサポート
        sections.push(child);
      }
    }

    for (const section of sections) {
      const trs = section.tagName.toLowerCase() === 'tr'
        ? [section]
        : Array.from(section.children).filter(c => c.tagName.toLowerCase() === 'tr');
      for (const tr of trs) {
        const cells = [];
        for (const cell of tr.children) {
          const cellTag = cell.tagName.toLowerCase();
          if (cellTag === 'th' || cellTag === 'td') {
            const cellDepth = depth + (section === tr ? 2 : 3);
            const text = cellDepth > MAX_CONVERT_DEPTH
              ? _literalText(cell.textContent || '', insideLink)
              : _convertChildren(cell, cellDepth, insideLink);
            cells.push(text.trim().replace(/\|/g, '\\|').replace(/\n/g, ' '));
          }
        }
        if (cells.length > 0) rows.push(cells);
      }
    }

    if (rows.length === 0) return '';

    // 全行で最大のセル数を算出し、不足分を空セルでパディング。
    // Math.max(...array) はスプレッド展開でスタックに積むため、行数が膨大（数万行）だと
    // Maximum call stack size exceeded になる。reduce で O(N) 比較に置き換える。
    const maxCols = rows.reduce((m, r) => r.length > m ? r.length : m, 0);
    for (const row of rows) {
      while (row.length < maxCols) {
        row.push('');
      }
    }

    const lines = [];
    // ヘッダー行
    lines.push('| ' + rows[0].join(' | ') + ' |');
    // セパレーター
    lines.push('| ' + rows[0].map(() => '---').join(' | ') + ' |');
    // ボディ行
    for (let i = 1; i < rows.length; i++) {
      lines.push('| ' + rows[i].join(' | ') + ' |');
    }

    return lines.join('\n');
  }

  /* ── コンテンツフィルターヘルパー ─────────────── */

  /**
   * バッジ画像 URL パターン（src / data-canonical-src で判定）
   * - Code Review Agent: gstatic.com/codereviewagent/ 配下の全画像
   * ※ shields.io バッジはユーザーが意図的に配置した CI/カバレッジバッジ等を
   *   含むため、フィルタ対象にしない
   */
  const _BADGE_URL_PATTERNS = [
    /gstatic\.com\/codereviewagent\//,
  ];

  /**
   * URL がバッジ画像パターンに一致するかを判定する
   * camo.githubusercontent.com プロキシの場合、パス末尾の hex エンコード部分もデコードして判定
   * @param {string} url
   * @returns {boolean}
   */
  function _matchesBadgeUrl(url) {
    if (!url) return false;
    // 直接一致チェック
    if (_BADGE_URL_PATTERNS.some((re) => re.test(url))) return true;

    // camo プロキシ経由: URL パスの hex 部分をデコードして元 URL を復元
    const camoMatch = url.match(/camo\.githubusercontent\.com\/[^/]+\/([0-9a-f]{20,})/i);
    if (camoMatch) {
      try {
        const decoded = camoMatch[1].replace(/([0-9a-f]{2})/gi, (_, hex) =>
          String.fromCharCode(parseInt(hex, 16))
        );
        if (_BADGE_URL_PATTERNS.some((re) => re.test(decoded))) return true;
      } catch {
        // デコード失敗は無視
      }
    }

    return false;
  }

  /**
   * バッジ画像要素（img / a で囲まれたバッジ）かどうかを判定する
   * Code Review Agent バッジ、camo プロキシ経由バッジに対応
   * @param {Element} el
   * @returns {boolean}
   */
  function _isCodeReviewAgentBadge(el) {
    const tag = el.tagName.toLowerCase();

    if (tag === 'img') {
      const src = el.getAttribute('src') || '';
      const canonical = el.getAttribute('data-canonical-src') || '';
      return _matchesBadgeUrl(src) || _matchesBadgeUrl(canonical);
    }

    if (tag === 'a') {
      // リンクの子要素がバッジ画像のみかチェック
      const img = el.querySelector('img');
      if (img && el.children.length === 1) {
        const src = img.getAttribute('src') || '';
        const canonical = img.getAttribute('data-canonical-src') || '';
        return _matchesBadgeUrl(src) || _matchesBadgeUrl(canonical);
      }
    }

    return false;
  }

  /* ── セキュリティヘルパー ────────────────────── */

  /**
   * 危険な URI スキームかどうかを判定する
   * セキュリティ: javascript:/vbscript:/data: スキームによる XSS を防止
   * 制御文字を除去し大文字小文字を無視して判定する
   * @param {string} url
   * @returns {boolean}
   */
  function _isDangerousScheme(url) {
    const normalized = url.replace(/[\x00-\x1f\x7f]/g, '').trim();
    return /^(javascript|vbscript|data):/i.test(normalized);
  }

  /**
   * Markdown リンクテキスト内の [ と ] をエスケープしてインジェクションを防止する。
   * ] だけでなく [ もエスケープするのは、一部パーサで `[foo [bar](x)](y)` のような
   * ネスト記法が通ってしまい、リンク構造が外側に漏れるのを防ぐため。
   * \ は、直後が ASCII 記号・改行か末尾（後続の記号を打ち消しうる）の場合にエスケープする。
   * @param {string} text
   * @returns {string}
   */
  function _sanitizeLinkText(text) {
    return text.replace(/\\(?=[!-/:-@[-`{-~\r\n]|\s*$)|[[\]]/g, '\\$&');
  }

  /** リンク内に直接置く文字列だけをエスケープする */
  function _literalText(text, insideLink) {
    return insideLink ? _sanitizeLinkText(text) : text;
  }

  /**
   * Markdown リンク URL 内の特殊文字をエンコードしてインジェクションを防止する。
   * 既に %XX エンコード済みの文字列を再エンコードしないよう、生の特殊文字のみ対象にする。
   * @param {string} url
   * @returns {string}
   */
  function _sanitizeLinkUrl(url) {
    return url
      .replace(/\(/g, '%28')       // ( → 片方だけの変換で括弧の対応が崩れるのを防止
      .replace(/\)/g, '%29')       // ) → Markdown リンク閉じ括弧インジェクション防止
      .replace(/[ \t]/g, '%20')    // 空白 → URL に生の空白が入るとパーサが誤認識
      .replace(/"/g, '%22')        // " → HTML 属性値境界での XSS 防止
      .replace(/'/g, '%27');       // ' → 同上
  }

  /** ブロックレベル要素の Set（毎回配列を生成する代わりに事前定義で O(1) 判定） */
  const _BLOCK_ELEMENTS = new Set([
    'div', 'section', 'article', 'aside', 'nav', 'main',
    'header', 'footer', 'figure', 'figcaption', 'details', 'summary',
  ]);

  /** 出力の前後が改行で区切られる要素 */
  const _BLOCK_OUTPUT_ELEMENTS = new Set([
    ..._BLOCK_ELEMENTS, 'body', 'p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'pre', 'blockquote',
  ]);

  /**
   * ブロックレベル要素かどうかを判定
   */
  function _isBlockElement(tag) {
    return _BLOCK_ELEMENTS.has(tag);
  }

  /* ── タイムスタンプ整形 ───────────────────────── */

  // 生成コストが高いため使い回す（タイムゾーンは省略時のローカル）
  const _TIMESTAMP_FORMAT = new Intl.DateTimeFormat('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  /**
   * ISO 8601 タイムスタンプを読みやすい形式に変換する
   * @param {string} raw
   * @returns {string}
   */
  function formatTimestamp(raw) {
    if (!raw) return '';
    try {
      const d = new Date(raw);
      if (isNaN(d.getTime())) return raw;
      return _TIMESTAMP_FORMAT.format(d);
    } catch {
      return raw;
    }
  }

  /* ── Markdown フォーマッタ ─────────────────────── */

  /**
   * PR 全体を Markdown にフォーマットする
   * @param {{
   *   title: string,
   *   body: string,
   *   bodyAuthor?: string,
   *   bodyTimestamp?: string,
   *   threads?: Array<Array<{author:string, body:string, filePath?:string, timestamp?:string}>>,
   *   comments?: Array<{author:string, body:string, filePath?:string, timestamp?:string}>
   * }} data
   * @returns {string}
   */
  function buildFullMarkdown(data) {
    const lines = [];

    // タイトル
    lines.push(`# ${data.title}`);
    lines.push('');

    // 本文
    if (data.body) {
      lines.push('## 本文');
      lines.push('');
      if (data.bodyAuthor) lines.push(`**投稿者:** ${data.bodyAuthor}`);
      if (data.bodyTimestamp) lines.push(`**日時:** ${formatTimestamp(data.bodyTimestamp)}`);
      if (data.bodyAuthor || data.bodyTimestamp) {
        lines.push('');
      }
      lines.push(data.body);
      lines.push('');
    }

    // レビューコメント
    // threads: Array<Array<comment>> 形式（スレッド階層あり）を優先
    // comments: Array<comment> 形式（GitHub 等のフラット配列）はフォールバック
    const threads = data.threads;
    const flatComments = data.comments;

    if (threads && threads.length > 0) {
      lines.push('## レビューコメント');
      lines.push('');
      threads.forEach((thread, i) => {
        lines.push(formatThreadAsComment(thread, i + 1));
        lines.push('');
      });
    } else if (flatComments && flatComments.length > 0) {
      lines.push('## レビューコメント');
      lines.push('');
      flatComments.forEach((c, i) => {
        lines.push(formatSingleComment(c, i + 1));
        lines.push('');
      });
    }

    return lines.join('\n').trim();
  }

  /**
   * スレッドの返信部分（2件目以降）を Markdown 行配列に追加する
   * @param {Array} replies - thread.slice(1) の配列
   * @param {string[]} lines - 追記先の行配列
   */
  function _formatReplies(replies, lines) {
    replies.forEach((c, i) => {
      lines.push('');
      lines.push('---');
      lines.push('');
      lines.push(`**↩ 返信 ${i + 1}**`);
      lines.push('');
      lines.push(formatSingleComment(c));
    });
  }

  /**
   * スレッド（親コメント＋返信）を「コメント N」見出し付きで Markdown にフォーマットする
   * buildFullMarkdown 内で使用する（全体コピー用）
   * @param {Array<{author:string, body:string, filePath?:string, timestamp?:string, diffContext?:any}>} thread
   * @param {number} index - コメント番号（1始まり）
   * @returns {string}
   */
  function formatThreadAsComment(thread, index) {
    if (!thread || thread.length === 0) return '';

    const lines = [];

    // 「コメント N」見出し
    lines.push(`### コメント ${index}`);
    lines.push('');

    // 親コメント（見出しは既に出力済みなので index=null で呼ぶ）
    lines.push(formatSingleComment(thread[0]));

    // 返信（2件目以降）
    _formatReplies(thread.slice(1), lines);

    return lines.join('\n');
  }

  /**
   * 単一コメントを Markdown にフォーマットする
   * @param {{ author: string, body: string, filePath?: string, timestamp?: string, diffContext?: { lineRange: string, diffLines: Array<{prefix: string, lineNum: string, code: string}> } }} comment
   * @param {number} [index]
   * @returns {string}
   */
  function formatSingleComment(comment, index) {
    const lines = [];
    // 「全てMDコピー」時のみ見出しを付与（個別コピー時は不要）
    if (index != null) {
      lines.push(`### コメント ${index}`);
      lines.push('');
    }

    // メタ情報（各項目を改行で区切る）
    if (comment.author) lines.push(`**投稿者:** ${comment.author}`);
    if (comment.timestamp) lines.push(`**日時:** ${formatTimestamp(comment.timestamp)}`);
    if (comment.filePath) lines.push(`**ファイル:** \`${comment.filePath}\``);
    if (comment.author || comment.timestamp || comment.filePath) {
      lines.push('');
    }

    // diff コンテキスト（対象ファイルの変更行・ソースコード）
    if (comment.diffContext) {
      const dc = comment.diffContext;
      if (dc.lineRange) {
        lines.push(`**対象行:** ${dc.lineRange}`);
        lines.push('');
      }
      if (dc.diffLines && dc.diffLines.length > 0) {
        // コード内にバックティック連続 (``` 以上) が含まれる場合、固定の ```diff では
        // フェンスが途中で閉じてしまい後続の Markdown 構造が壊れる。
        const fence = _backtickFence(dc.diffLines.map((dl) => dl.code || '').join('\n'), 3);
        lines.push(`${fence}diff`);
        dc.diffLines.forEach((dl) => {
          lines.push(`${dl.prefix}${dl.code}`);
        });
        lines.push(fence);
        lines.push('');
      }
    }

    // 本文
    lines.push(comment.body);

    return lines.join('\n');
  }

  /**
   * スレッド配列から重複スレッドを除去する
   * 最初のコメントの author + filePath + body + timestamp + lineRange をキーとして判定する。
   * timestamp と lineRange を含めることで、同一レビュアーが同一ファイルに
   * 同文コメント（例: "nit"）を複数残した場合の誤除去を防ぐ。
   * @param {Array<Array>} threads
   * @returns {Array<Array>}
   */
  function deduplicateThreads(threads) {
    // 先に見つけた方を優先し、欠けている項目だけ補う（入力は変更しない）。
    const _fillMissing = (base, other) => ({
      ...base,
      filePath: base.filePath || other.filePath,
      timestamp: base.timestamp || other.timestamp,
      diffContext: base.diffContext || other.diffContext,
    });
    const byRoot = new Map();
    // サイトのコメント ID があれば、取得元で本文の空白やファイル表記が違っても同じコメントとみなす。
    const commentKey = (comment) => comment.sourceId ? `id:${comment.sourceId}` : `${comment.author}::${comment.filePath || ''}::${comment.body || ''}::${comment.timestamp || ''}::${comment.diffContext?.lineRange || ''}`;
    for (const thread of threads) {
      if (!thread || thread.length === 0) continue;
      const key = commentKey(thread[0]);
      let entry = byRoot.get(key);
      if (!entry) {
        entry = { comments: [thread[0]], replies: new Set() };
        byRoot.set(key, entry);
      } else {
        entry.comments[0] = _fillMissing(entry.comments[0], thread[0]);
      }
      // 同じ親の別ソースにしかない返信は残し、入力スレッドは変更しない。
      for (const reply of thread.slice(1)) {
        const replyKey = commentKey(reply);
        if (entry.replies.has(replyKey)) continue;
        entry.replies.add(replyKey);
        entry.comments.push(reply);
      }
    }
    return Array.from(byRoot.values(), entry => entry.comments);
  }

  return {
    buildFullMarkdown,
    formatSingleComment,
    htmlToMarkdown,
    collapseBlankLines,
    formatSuggestion,
    formatTimestamp,
    deduplicateThreads,
    // リンクのテキスト/URL エスケープを他 extractor（Teams 添付リンク等）からも再利用できるよう公開する。
    sanitizeLinkText: _sanitizeLinkText,
    sanitizeLinkUrl: _sanitizeLinkUrl,
  };
})();
