/**
 * Popup スクリプト（アクション集約版）
 *
 * 役割:
 *   - 現在タブのコンテンツスクリプトに rfmd:status を問い合わせ、
 *     サイトに合うアクションボタンを popup 内に描画する。
 *   - ボタンクリックで rfmd:extract を送信。
 *       mode='download' → コンテンツスクリプト側で保存（DOM・セッション cookie がある側）
 *       mode='copy'     → 文字列を受け取り popup 側でクリップボードに書き込む
 *                         （navigator.clipboard はフォーカス必須＝popup 側で実行する必要がある）
 *   - カスタムドメイン Azure DevOps の許可フローは従来どおり popup が担う。
 */

/** PR パス判定用の正規表現（カスタムドメイン検出のフォールバックに使用） */
const RE_GITHUB_HOST = /^https?:\/\/(www\.)?github\.com\//;
const RE_GITHUB_PR = /\/pull\/\d+/;
const RE_GITHUB_PR_LIST = /^https?:\/\/[^/]+\/(?:[^/?#]+\/[^/?#]+\/)?pulls(?:[/?#]|$)/;
const RE_DEVOPS_HOST = /^https?:\/\/(dev\.azure\.com|[^/]+\.visualstudio\.com)\//;
const RE_DEVOPS_PR = /\/_git\/[^/]+\/pullrequest\/\d+/i;
const RE_DEVOPS_PR_LIST = /\/_git\/[^/]+\/pullrequests/i;
const RE_CODECOMMIT_HOST = /^https?:\/\/([^/]+\.)?console\.aws\.amazon\.com\//;
const RE_CODECOMMIT_PR = /\/codesuite\/codecommit\/repositories\/[^/]+\/pull-requests\/\d+/i;
const RE_SHAREPOINT_HOST = /^https?:\/\/[^/]+\.sharepoint\.com\//;
const RE_SHAREPOINT_STREAM = /\/stream\.aspx/i;
const RE_TEAMS_HOST = /^https?:\/\/([^/]+\.)?(teams\.microsoft\.com|teams\.live\.com|teams\.cloud\.microsoft)\//;

// 言語: <html lang> を同期で合わせる（kagayoi-support の module script より前に実行される classic script）。
Localizer.applyDocumentLang();

/** アクション完了フィードバックの表示時間 (ms) */
const FEEDBACK_MS = 1500;

/** SiteType → 表示名（SharePoint 会議録画だけ翻訳対象。他は製品名なので全言語で同一） */
function _siteLabel(siteType) {
  switch (siteType) {
    case 'github': return 'GitHub';
    case 'devops': return 'Azure DevOps';
    case 'codecommit': return 'AWS CodeCommit';
    case 'sharepoint_teams': return Localizer.t('siteSharepointMeeting', undefined, 'SharePoint meeting recording');
    case 'teams_chat': return 'Microsoft Teams';
    default: return '';
  }
}

/**
 * アクションアイコン（Lucide 風の stroke SVG マークアップ）。
 * stroke="currentColor" なので CSS の .pop-icon の color を継承する。
 * 値は自前定義の固定文字列で外部入力を含まない（_buildSvg で安全に DOM 化する）。
 */
const ICON = {
  download: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>',
  copy: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  check: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
};

let _currentTabId = null;

/* ── DOM ヘルパ ─────────────────────────────────── */

function _setStatus(msg, kind) {
  const el = document.getElementById('status');
  el.textContent = msg;
  el.className = 'status status--' + (kind || 'inactive');
}
const _setActive = (m) => _setStatus(m, 'active');
const _setInactive = (m) => _setStatus(m, 'inactive');
const _setNeedsPermission = (m) => _setStatus(m, 'needs-permission');

function _setNote(msg) {
  document.getElementById('note').textContent = msg || '';
}

/** 画面に出さず、支援技術だけに通知する。 */
function _announce(msg) {
  document.getElementById('announce').textContent = msg || '';
}

/** 実行前にフォーカスがあったボタンへ戻す。利用者が別の場所へ移していたら奪わない。 */
function _restoreFocus(btn, hadFocus) {
  const active = document.activeElement;
  if (hadFocus && (active === document.body || active === btn)) btn.focus({ preventScroll: true });
}

function _clearActions() {
  document.getElementById('actions').replaceChildren();
}

/**
 * SVG マークアップ文字列を DOM ノード化する（innerHTML 不使用）。
 * DOMParser('image/svg+xml') + importNode は button_injector.js の _buildSvg と同型の
 * 確立パターン。innerHTML 代入を避けて Firefox AMO の UNSAFE_VAR_ASSIGNMENT lint を回避する。
 * @param {string} svgString 自前定義の固定 SVG マークアップ
 * @returns {SVGElement|null}
 */
function _buildSvg(svgString) {
  try {
    const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
    if (doc.querySelector('parsererror')) return null;
    return document.importNode(doc.documentElement, true);
  } catch {
    return null;
  }
}

/**
 * pop ボタンの内容を「アイコン span（SVG）+ ラベル span」で DOM 構築する（innerHTML 不使用）。
 * @param {HTMLButtonElement} btn
 * @param {string} iconSvg ICON マップの SVG マークアップ
 * @param {string} label
 */
function _setPopBtnContent(btn, iconSvg, label) {
  const iconSpan = document.createElement('span');
  iconSpan.className = 'pop-icon';
  const svg = iconSvg ? _buildSvg(iconSvg) : null;
  if (svg) iconSpan.appendChild(svg);
  const labelSpan = document.createElement('span');
  labelSpan.className = 'pop-label';
  labelSpan.textContent = label;
  btn.replaceChildren(iconSpan, labelSpan);
}

/**
 * アクションボタンを 1 つ追加する。
 * @param {{label:string, icon:string, kind:string, mode:string, primary?:boolean}} opt
 */
function _addActionButton({ label, icon, kind, mode, primary }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pop-btn' + (primary ? ' pop-btn--primary' : '');
  // フィードバック後の復元用に元のアイコン/ラベルを保持してから構築する
  btn._origIcon = icon;
  btn._origLabel = label;
  _setPopBtnContent(btn, icon, label);
  btn.addEventListener('click', () => _runAction(btn, kind, mode));
  document.getElementById('actions').appendChild(btn);
  return btn;
}

/**
 * Teams 用の収集開始月ドロップダウン（今月 / 先月から / 2か月前から / 3か月前から）を actions の先頭に追加する。
 * 値はカレンダー月オフセット（0/1/2/3）。_runAction が teams-md のときこの値を monthsAgo として送る。
 * 指定月の月初から現在まで。履歴が短ければ取得できた分を保存する。
 */
function _addTeamsPeriodControl() {
  const wrap = document.createElement('div');
  wrap.className = 'pop-period';

  const label = document.createElement('label');
  label.className = 'pop-period__label';
  label.setAttribute('for', 'teams-period');
  label.textContent = Localizer.t('popupPeriodLabel', undefined, 'Collection start month');

  const select = document.createElement('select');
  select.id = 'teams-period';
  select.className = 'pop-period__select';
  [
    ['0', Localizer.t('popupPeriodThisMonth', undefined, 'This month')],
    ['1', Localizer.t('popupPeriodLastMonth', undefined, 'From last month')],
    ['2', Localizer.t('popupPeriodTwoMonths', undefined, 'From 2 months ago')],
    ['3', Localizer.t('popupPeriodThreeMonths', undefined, 'From 3 months ago')],
  ].forEach(([value, text]) => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = text;
    select.appendChild(opt);
  });

  wrap.append(label, select);
  document.getElementById('actions').appendChild(wrap);
}

/* ── クリップボード（popup 側で実行）─────────────── */

async function _copyToClipboard(text) {
  if (typeof text !== 'string' || text === '') return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // フォールバックへ
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/* ── アクション実行 ─────────────────────────────── */

async function _runAction(btn, kind, mode) {
  if (btn.disabled || _currentTabId == null) return;
  // 実行中はボタンに加えて期間 select も無効化する（操作の一貫性）。復帰も同じ集合を使う。
  const allBtns = document.querySelectorAll('#actions .pop-btn, #actions .pop-period__select');
  const hadFocus = document.activeElement === btn;
  allBtns.forEach((b) => { b.disabled = true; });
  _setNote('');
  _announce('');

  const isTeams = kind === 'teams-md';
  const labelEl = btn.querySelector('.pop-label');
  if (labelEl) {
    labelEl.textContent = isTeams
      ? Localizer.t('popupButtonStarting', undefined, 'Starting…')
      : Localizer.t('popupButtonFetching', undefined, 'Fetching…');
  }

  // Teams は収集開始月（0=今月 / 1=先月から / 2=2か月前から / 3=3か月前から）を渡す
  let monthsAgo;
  if (isTeams) {
    const sel = document.getElementById('teams-period');
    const v = sel ? parseInt(sel.value, 10) : NaN;
    monthsAgo = Number.isFinite(v) ? v : 0;
  }

  let success = false;
  let errMsg = '';
  try {
    const res = await chrome.tabs.sendMessage(_currentTabId, { type: 'rfmd:extract', kind, mode, monthsAgo });
    if (!res || !res.ok) {
      errMsg = res?.error || Localizer.t('popupErrorRunFailed', undefined, 'The action failed to run');
    } else if (res.started) {
      // Teams: 収集はページ側オーバーレイで継続する。popup は用済み（閉じても継続・中止可）。
      _showStartedFeedback(btn, allBtns, hadFocus);
      return;
    } else if (mode === 'copy') {
      success = await _copyToClipboard(res.text || '');
      if (!success) errMsg = Localizer.t('popupErrorCopyFailed', undefined, 'Could not copy to the clipboard');
    } else {
      success = true;
    }
  } catch (e) {
    errMsg = e?.message || String(e);
    // コンテンツスクリプトが応答しない / 拡張更新で context 無効化（ページ再読込が必要）
    if (/Receiving end does not exist|message (?:port|channel)(?: is)? closed|context invalidated/i.test(errMsg)) {
      errMsg = Localizer.t('popupErrorStalePage', undefined, 'The extension was updated or the page is out of date. Reload the page and try again.');
    }
  }

  _showFeedback(btn, success, errMsg, allBtns, hadFocus);
}

/**
 * Teams 収集の「開始しました」フィードバック。
 * 実際の収集・進捗・中止・保存はページ側オーバーレイが担うため、popup は案内だけ出す。
 */
function _showStartedFeedback(btn, allBtns, hadFocus) {
  btn.classList.add('pop-btn--success');
  _setPopBtnContent(btn, ICON.check, Localizer.t('popupButtonStartedOnPage', undefined, 'Started on the page'));
  _setNote(Localizer.t('popupNoteTeamsStarted', undefined, 'Progress appears in the panel at the bottom right of the page. You can safely close this popup.'));
  setTimeout(() => {
    btn.classList.remove('pop-btn--success');
    _setPopBtnContent(btn, btn._origIcon, btn._origLabel);
    allBtns.forEach((b) => { b.disabled = false; });
    _restoreFocus(btn, hadFocus);
  }, FEEDBACK_MS);
}

function _showFeedback(btn, success, errMsg, allBtns, hadFocus) {
  btn.classList.add(success ? 'pop-btn--success' : 'pop-btn--error');
  // 成功時はアイコンをチェックに化けさせる（達成感のマイクロインタラクション）。
  // 失敗時は元アイコンのまま色だけ警告色に。
  _setPopBtnContent(
    btn,
    success ? ICON.check : btn._origIcon,
    success ? Localizer.t('popupFeedbackDone', undefined, 'Done') : Localizer.t('popupFeedbackFailed', undefined, 'Failed')
  );
  if (!success && errMsg) _setNote(Localizer.t('popupErrorPrefix', [errMsg], 'Error: $1'));
  if (success) _announce(Localizer.t('popupFeedbackDone', undefined, 'Done'));

  setTimeout(() => {
    btn.classList.remove('pop-btn--success', 'pop-btn--error');
    _setPopBtnContent(btn, btn._origIcon, btn._origLabel);
    allBtns.forEach((b) => { b.disabled = false; });
    _restoreFocus(btn, hadFocus);
  }, FEEDBACK_MS);
}

/* ── サイト別レンダリング ───────────────────────── */

/**
 * 利用不可の理由に応じて案内文言を出し分ける。
 * 401/タイムアウト/ネットワーク等は「取得失敗（要再ログイン）」、それ以外は既定文言。
 */
function _unavailableMessage(status, defaultMsg) {
  const reason = status && status.reason ? String(status.reason) : '';
  // ID 未取得やページ切替は「無い」と断定せず、再読み込みを案内する
  if (reason === 'no-ids' || reason === 'page-changed') {
    return Localizer.t('popupStatusReloadPage', undefined, 'Reload the page and try again');
  }
  if(/^error:|timeout|abort|\b401\b|\b403\b|network/i.test(reason)) {
    return Localizer.t('popupUnavailableFetchFailed', undefined, 'Failed to fetch the information. Check that you are signed in, reload the page and try again.');
  }
  return defaultMsg;
}

function _renderForStatus(status) {
  _clearActions();
  _setNote('');
  const { siteType, pageType, available, title } = status || {};

  if (!siteType || siteType === 'unknown') {
    _setInactive(Localizer.t('popupStatusOpenSupported', undefined, 'Open a supported page'));
    return;
  }

  // PR 一覧ページ: “どの PR か” が定まらないので案内のみ（行ボタンはページ側に残してある）
  if (pageType === 'list') {
    _setActive(Localizer.t('popupStatusPrList', [_siteLabel(siteType) || siteType], '$1 PR list'));
    _setNote(Localizer.t('popupNoteList', undefined, 'Open a PR to download or copy it here. You can also download directly from the button on each row of the list.'));
    return;
  }

  if (siteType === 'github' || siteType === 'devops' || siteType === 'codecommit') {
    _setActive(title
      ? Localizer.t('popupStatusPrWithTitle', [_siteLabel(siteType), title], '$1 PR: $2')
      : Localizer.t('popupStatusPr', [_siteLabel(siteType)], '$1 PR'));
    _addActionButton({ label: Localizer.t('buttonDownloadMd', undefined, 'Download as MD'), icon: ICON.download, kind: 'pr', mode: 'download', primary: true });
    _addActionButton({ label: Localizer.t('buttonCopyMd', undefined, 'Copy MD'), icon: ICON.copy, kind: 'pr', mode: 'copy' });
    return;
  }

  if (siteType === 'sharepoint_teams') {
    if (!available) {
      _setInactive(_unavailableMessage(status, Localizer.t('popupUnavailableNoTranscript', undefined, 'This recording has no transcript')));
      return;
    }
    _setActive(Localizer.t('popupStatusSharepointDetected', undefined, 'SharePoint meeting recording detected'));
    _addActionButton({ label: Localizer.t('buttonDownloadVtt', undefined, 'Download as VTT'), icon: ICON.download, kind: 'vtt', mode: 'download', primary: true });
    _addActionButton({ label: Localizer.t('buttonCopyVtt', undefined, 'Copy VTT'), icon: ICON.copy, kind: 'vtt', mode: 'copy' });
    return;
  }

  if (siteType === 'teams_chat') {
    if (!available) {
      _setInactive(_unavailableMessage(status, Localizer.t('popupUnavailableOpenChat', undefined, 'Open a chat or channel')));
      return;
    }
    _setActive(title
      ? Localizer.t('popupStatusTeamsWithTitle', [title], 'Teams: $1')
      : Localizer.t('popupStatusTeamsChat', undefined, 'Teams chat'));
    _addTeamsPeriodControl();
    _addActionButton({ label: Localizer.t('buttonDownloadMd', undefined, 'Download as MD'), icon: ICON.download, kind: 'teams-md', mode: 'download', primary: true });
    _addActionButton({ label: Localizer.t('buttonCopyMd', undefined, 'Copy MD'), icon: ICON.copy, kind: 'teams-md', mode: 'copy' });
    _setNote(Localizer.t('popupNoteTeams', undefined, 'Collects the history that can be retrieved from the selected month up to now.'));
    return;
  }

  _setInactive(Localizer.t('popupStatusOpenSupported', undefined, 'Open a supported page'));
}

/* ── コンテンツスクリプト未到達時（URL ベースのフォールバック）──── */

/** DevOps PR ページ（詳細 or 一覧）を判定 */
function _isDevOpsPRPath(url) {
  return RE_DEVOPS_PR.test(url) || RE_DEVOPS_PR_LIST.test(url);
}

/**
 * 権限の origin パターンを作る。Firefox の match pattern はポート番号を指定できない。
 * ⚠️ 同期必須: src/service_worker.js の originPattern と同じ定義を保つ。
 */
function originPattern(url) {
  const u = new URL(url);
  return chrome.runtime.getURL('').startsWith('moz-extension:')
    ? `https://${u.hostname}/*`
    : `${u.origin}/*`;
}

async function _hasOriginPermission(url) {
  try {
    return await chrome.permissions.contains({ origins: [originPattern(url)] });
  } catch {
    return false;
  }
}

/**
 * active tab 内で Azure DevOps シグナルを検証する（permission 取得後に呼ぶ）。
 *
 * ⚠️ 同期必須: src/service_worker.js の verifyAzureDevOpsInTab と意図的な**コピー**。
 *    MV3 は Service Worker と popup 間でモジュール共有できないため並存している。
 *    判定ロジックを変更した際は必ず両方に反映すること。変更の起点: service_worker.js が正。
 */
async function _verifyAzureDevOpsInTab(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        try {
          if (typeof VSS !== 'undefined' || typeof TfsContext !== 'undefined') return true;
        } catch {}
        if (document.querySelector('.repos-pr-details-page')) return true;
        if (document.querySelector('[class*="bolt-header"]')) return true;
        if (document.querySelector('[class*="repos-pr-"]')) return true;
        const scripts = document.querySelectorAll('script[src]');
        for (const s of scripts) {
          const src = s.getAttribute('src') || '';
          if (/VSS\.SDK|ms\.vss-tfs-web|_static\/tfs/.test(src)) return true;
        }
        return false;
      },
    });
    return results?.[0]?.result === true;
  } catch (e) {
    console.debug('[ReviewForMD] DevOps verification failed:', e?.message || e);
    return false;
  }
}

/**
 * active tab にコンテンツスクリプト一式を注入する（service_worker に委譲）。
 * ファイルリストの権威は service_worker.js 一箇所に集約している。
 */
async function _injectContentScriptsInTab(tabId, url) {
  try {
    const res = await chrome.runtime.sendMessage({ type: 'rfmd:request-injection', tabId, url });
    return !!(res && res.ok);
  } catch (e) {
    console.error('[ReviewForMD] Popup injection request failed:', e?.message || e);
    return false;
  }
}

/**
 * コンテンツスクリプトに届かなかった場合の処理。
 * カスタムドメイン DevOps の許可フロー or 案内表示。
 */
async function _handleNoContentScript(tab) {
  const url = tab.url;

  // カスタムドメイン Azure DevOps の可能性（URL パスベース）→ 許可フロー
  // 任意権限は https だけなので、それ以外では許可ボタンを出さない
  if (url.startsWith('https:') && _isDevOpsPRPath(url) && !RE_DEVOPS_HOST.test(url)) {
    const granted = await _hasOriginPermission(url);
    if (granted) {
      _setInactive(Localizer.t('popupStatusVerifyingDevops', undefined, 'Verifying Azure DevOps…'));
      const isDevOps = await _verifyAzureDevOpsInTab(tab.id);
      if (!isDevOps) {
        _setInactive(Localizer.t('popupStatusDevopsVerifyFailed', undefined, 'Could not verify this as Azure DevOps'));
        return;
      }
      _setInactive(Localizer.t('popupStatusInjecting', undefined, 'Injecting the content script…'));
      const ok = await _injectContentScriptsInTab(tab.id, url);
      if (ok) {
        // 注入後に状態を取り直してボタンを描画
        const status = await _queryStatus(tab.id);
        if (status) _renderForStatus(status);
        else _setInactive(Localizer.t('popupStatusInjected', undefined, 'Injected. Reload the page.'));
      } else {
        _setInactive(Localizer.t('popupStatusInjectFailed', undefined, 'Injection failed. Reload the page.'));
      }
      return;
    }
    _showGrantFlow(tab, url);
    return;
  }

  // 既知の対応ドメインなのに届かない → コンテンツスクリプト未ロード（インストール直後など）
  const isKnownTarget =
    (RE_GITHUB_HOST.test(url) && (RE_GITHUB_PR.test(url) || RE_GITHUB_PR_LIST.test(url))) ||
    (RE_DEVOPS_HOST.test(url) && _isDevOpsPRPath(url)) ||
    (RE_CODECOMMIT_HOST.test(url) && RE_CODECOMMIT_PR.test(url)) ||
    (RE_SHAREPOINT_HOST.test(url) && RE_SHAREPOINT_STREAM.test(url)) ||
    RE_TEAMS_HOST.test(url);

  if (isKnownTarget) {
    _setInactive(Localizer.t('popupStatusReloadPage', undefined, 'Reload the page and try again'));
    return;
  }

  _setInactive(Localizer.t('popupStatusOpenSupported', undefined, 'Open a supported page'));
}

/** カスタムドメイン許可ボタンの提示とハンドラ結線 */
function _showGrantFlow(tab, url) {
  const grantBtn = document.getElementById('grant-btn');
  const grantHint = document.getElementById('grant-hint');
  _setNeedsPermission(Localizer.t('popupStatusNeedsPermission', undefined, 'Custom domain detected. Allow the permission with the button below'));
  grantBtn.classList.add('grant-btn--visible');
  grantHint.classList.add('grant-hint--visible');

  // onclick 代入で冪等化（_showGrantFlow が複数回呼ばれてもリスナー多重登録しない）
  grantBtn.onclick = async () => {
    grantBtn.disabled = true;
    grantBtn.textContent = Localizer.t('popupGrantRequesting', undefined, 'Requesting permission…');
    const origin = originPattern(url);
    try {
      // chrome.permissions.request は user gesture (クリック) 内でのみ呼べる
      const permOk = await chrome.permissions.request({ origins: [origin] });
      if (!permOk) {
        grantBtn.disabled = false;
        grantBtn.textContent = Localizer.t('popupGrantButton', undefined, 'Allow on this site');
        _setNeedsPermission(Localizer.t('popupPermissionCancelled', undefined, 'The permission request was cancelled'));
        return;
      }
      grantBtn.textContent = Localizer.t('popupStatusVerifyingDevops', undefined, 'Verifying Azure DevOps…');
      const isDevOps = await _verifyAzureDevOpsInTab(tab.id);
      if (!isDevOps) {
        try { await chrome.permissions.remove({ origins: [origin] }); } catch {}
        grantBtn.disabled = false;
        grantBtn.textContent = Localizer.t('popupGrantButton', undefined, 'Allow on this site');
        _setNeedsPermission(Localizer.t('popupPermissionRevoked', undefined, 'Could not verify this as Azure DevOps. The permission was revoked'));
        return;
      }
      // 検証OK → タブをリロードして service_worker 経由で正規ルートで注入
      await chrome.tabs.reload(tab.id);
      window.close();
    } catch (e) {
      grantBtn.disabled = false;
      grantBtn.textContent = Localizer.t('popupGrantButton', undefined, 'Allow on this site');
      _setNeedsPermission(Localizer.t('popupErrorPrefix', [String(e?.message || e)], 'Error: $1'));
    }
  };
}

/* ── 起動 ─────────────────────────────────────── */

async function _queryStatus(tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'rfmd:status' });
  } catch {
    return null; // コンテンツスクリプト未注入
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  // 保存済みの表示言語を読み込み、HTML の静的文言を置換してから言語切替 UI を組み立てる。
  await Localizer.ready;
  await Localizer.ensureFresh();
  Localizer.localizeDocument();
  Localizer.mountLanguageSelect(document.getElementById('uiLanguage'));

  _setStatus(Localizer.t('popupStatusChecking', undefined, 'Checking…'), 'inactive');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) {
      _setInactive(Localizer.t('popupStatusTabUnavailable', undefined, 'Could not get the tab information'));
      return;
    }
    _currentTabId = tab.id;

    const status = await _queryStatus(tab.id);
    if (status) {
      _renderForStatus(status);
    } else {
      await _handleNoContentScript(tab);
    }
  } catch {
    _setInactive(Localizer.t('popupStatusTabUnavailable', undefined, 'Could not get the tab information'));
  }
});
