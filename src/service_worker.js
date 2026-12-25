/**
 * ReviewForMD - Service Worker
 *
 * カスタムドメインの DevOps を含む SPA ナビゲーションに対応するため、
 * webNavigation API を使って対象ページ遷移を監視し、
 * 必要に応じてコンテンツスクリプトを動的注入する。
 *
 * 対象:
 *   - GitHub / Azure DevOps の PR ページ
 *   - SharePoint Stream (Teams 会議録画) ページ
 */

// 多言語化: Chrome の service worker は importScripts で共通モジュールを読む。
// Firefox の background.scripts には importScripts が無く、manifest の scripts 先頭で
// 同じファイルを読み込み済み（scripts/create-firefox-manifest.mjs）なので何もしない。
if (typeof importScripts === 'function') {
  importScripts('/src/shared/ui-localizer.js');
}

/** DevOps の URL パターン（パス部分のみ）。未知のホストではこれだけを対象にする。 */
const DEVOPS_PATH_PATTERNS = [
  /\/_git\/[^/]+\/pullrequest\/\d+/i,       // Azure DevOps PR 詳細
  /\/_git\/[^/]+\/pullrequests\b/i,         // Azure DevOps PR 一覧
];

/** 既知ドメインのナビゲーション対象ページの URL パターン（パス部分のみ） */
const NAV_PATH_PATTERNS = [
  ...DEVOPS_PATH_PATTERNS,
  /\/pull\/\d+/,                           // GitHub PR 詳細
  /^\/(?:[^/]+\/[^/]+\/)?pulls(?:\/|$)/,    // GitHub PR 一覧
  /\/codesuite\/codecommit\/repositories\/[^/]+\/pull-requests\/\d+/i, // AWS CodeCommit PR 詳細
  /\/stream\.aspx/i,                        // SharePoint Stream (Teams 会議録画)
];

/**
 * URL が対象ページかどうかを判定する
 * @param {string} url
 * @returns {boolean}
 */
function isTargetPageUrl(url) {
  try {
    const u = new URL(url);
    const patterns = isKnownDomain(url) ? NAV_PATH_PATTERNS : DEVOPS_PATH_PATTERNS;
    return patterns.some((re) => re.test(u.pathname));
  } catch {
    return false;
  }
}

/**
 * 既知ドメイン（manifest の matches で静的注入済み）かどうかを判定
 * @param {string} url
 * @returns {boolean}
 */
function isKnownDomain(url) {
  try {
    const host = new URL(url).hostname;
    return (
      host === 'github.com' ||
      host.endsWith('.github.com') ||
      host === 'dev.azure.com' ||
      host.endsWith('.visualstudio.com') ||
      host === 'console.aws.amazon.com' ||
      host.endsWith('.console.aws.amazon.com') ||
      host.endsWith('.sharepoint.com')
    );
  } catch {
    return false;
  }
}

/**
 * DevOps の既知ドメインか。
 * injectContentScripts のファイルリストは DevOps 用 extractor のみなので、
 * 既知ドメインのフォールバック注入はこのドメインに限定する（誤った extractor セットの注入防止）。
 * @param {string} url
 * @returns {boolean}
 */
function isDevOpsKnownDomain(url) {
  try {
    const host = new URL(url).hostname;
    return host === 'dev.azure.com' || host.endsWith('.visualstudio.com');
  } catch {
    return false;
  }
}

/**
 * AWS CodeCommit（マネジメントコンソール）の既知ドメインか。
 * CodeCommit は静的注入が `/codesuite/codecommit/*` にしかマッチしないため、
 * 別サービス（例: /ec2）から AWS コンソールの SPA で CodeCommit PR へ遷移すると
 * コンテンツスクリプトが未ロードになる。その場合のフォールバック動的注入対象にする。
 * @param {string} url
 * @returns {boolean}
 */
function isCodeCommitKnownDomain(url) {
  try {
    const host = new URL(url).hostname;
    return host === 'console.aws.amazon.com' || host.endsWith('.console.aws.amazon.com');
  } catch {
    return false;
  }
}

/**
 * 動的注入に使うサイト固有 extractor ファイルを URL から選ぶ。
 * 動的注入の対象は「カスタムドメイン DevOps」と「CodeCommit 既知ドメインの SPA 遷移」の 2 経路のみ。
 * GitHub / SharePoint / Teams は静的注入に委ねるため対象外（誤った extractor セットの注入防止）。
 * @param {string} url
 * @returns {string}
 */
function extractorFileForUrl(url) {
  return isCodeCommitKnownDomain(url)
    ? 'src/extractors/codecommit_extractor.js'
    : 'src/extractors/devops_extractor.js';
}

/**
 * 権限の origin パターンを作る。Firefox の match pattern はポート番号を指定できない。
 * ⚠️ 同期必須: popup/popup.js の originPattern と同じ定義を保つ。
 * @param {string} url
 * @returns {string}
 */
function originPattern(url) {
  const u = new URL(url);
  return chrome.runtime.getURL('').startsWith('moz-extension:')
    ? `https://${u.hostname}/*`
    : `${u.origin}/*`;
}

/**
 * 指定 URL のオリジンに対して host_permissions が付与されているか確認
 * @param {string} url
 * @returns {Promise<boolean>}
 */
async function hasOriginPermission(url) {
  try {
    return await chrome.permissions.contains({ origins: [originPattern(url)] });
  } catch {
    return false;
  }
}

/**
 * 指定タブが本物の Azure DevOps か検証する。
 * 過去に許可済みのオリジン（一度 DevOps として許可された後、同オリジン上で
 * 偽装 PR URL を持つ非 DevOps ページが作られたケース）への注入を防ぐため、
 * カスタムドメインの自動注入前にも検証する。
 *
 * ⚠️ 同期必須: popup/popup.js の verifyAzureDevOpsInTab と意図的な**コピー**である。
 *    Service Worker と popup はモジュール共有できない MV3 の制約のため、
 *    どちらかのシグナル判定を変更した際はもう一方にも必ず反映すること。
 *    シグナルが分裂するとセキュリティ検証が一方で緩くなる。
 *    変更の起点: **このファイル (service_worker.js) を正として変更し、popup.js に転記する**。
 *
 * @param {number} tabId
 * @returns {Promise<boolean>}
 */
async function verifyAzureDevOpsInTab(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        // VSS グローバルで確実に判定できる最速パス
        try {
          if (typeof VSS !== 'undefined' || typeof TfsContext !== 'undefined') return true;
        } catch {}
        // DOM シグナル: Azure DevOps 固有の Formula DS クラス
        if (document.querySelector('.repos-pr-details-page')) return true;
        if (document.querySelector('[class*="bolt-header"]')) return true;
        if (document.querySelector('[class*="repos-pr-"]')) return true;
        // script src の URL パターン
        const scripts = document.querySelectorAll('script[src]');
        for (const s of scripts) {
          const src = s.getAttribute('src') || '';
          if (/VSS\.SDK|ms\.vss-tfs-web|_static\/tfs/.test(src)) return true;
        }
        // `outerHTML` を全体シリアライズするフォールバックは削除:
        // - 大規模ページで 1-5MB の文字列シリアライズ + IPC が発生する
        // - 上記の script src ループで同等のシグナルが検出可能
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
 * 「権限が必要」をユーザーに知らせるバッジをアイコンに表示
 * @param {number} tabId
 */
async function showNeedPermissionBadge(tabId) {
  try {
    await chrome.action.setBadgeText({ tabId, text: '!' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#cf222e' });
    // 選択中の表示言語で案内する（辞書の読み込み完了を待つ）。
    await Localizer.ready;
    await chrome.action.setTitle({
      tabId,
      title: Localizer.t(
        'badgeNeedPermissionTitle',
        [Localizer.t('appName', undefined, 'Multi Markdown Copy')],
        'Click the extension icon to allow it on this site'
      ),
    });
  } catch {
    // タブが閉じた等
  }
}

/**
 * バッジをクリア（注入成功時）
 * @param {number} tabId
 */
async function clearBadge(tabId) {
  try {
    await chrome.action.setBadgeText({ tabId, text: '' });
    await chrome.action.setTitle({ tabId, title: '' });
  } catch {
    // タブが閉じた等
  }
}

/**
 * コンテンツスクリプトを動的に注入する（カスタムドメイン DevOps 対応）
 * @param {number} tabId
 * @param {string} url - パーミッション確認用
 * @returns {Promise<boolean>} 注入済みになったら true
 */
async function injectContentScripts(tabId, url) {
  // 任意権限は https だけなので、それ以外では許可を促すバッジを出さない。
  const canRequestPermission = !!url?.startsWith('https:');
  // カスタムドメインで host_permissions が無い場合、注入は失敗する。
  // ユーザーに分かるようバッジで通知し、popup 経由で許可を要求する。
  //
  // 例外: known domain (manifest host_permissions で静的許可済みのホスト) は
  // permission チェックをスキップする。
  // optional_host_permissions: ["https://*/*"] と既知ホスト範囲が重なるため、
  // chrome.permissions.contains() が false を返すケースがあり、
  // sendMessage 失敗時の動的注入リカバリ経路が no-op 化してしまうのを防ぐ。
  const isCustomDomain = url && !isKnownDomain(url);
  if (isCustomDomain && !(await hasOriginPermission(url))) {
    if (canRequestPermission) await showNeedPermissionBadge(tabId);
    return false;
  }

  // セキュリティ: カスタムドメインで権限はあっても、必ず DevOps シグナル検証してから注入する。
  // 過去に正規 DevOps として許可した後、同オリジン上で偽装 /_git/.../pullrequest 形式 URL を
  // 持つ非 DevOps ページが作られた場合の注入バイパス攻撃を防止。
  if (isCustomDomain && !(await verifyAzureDevOpsInTab(tabId))) {
    console.debug('[ReviewForMD] Skip injection: not a verified Azure DevOps page');
    return false;
  }

  try {
    // 既に注入済みか確認
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => typeof SiteDetector !== 'undefined',
    });

    if (results?.[0]?.result === true) {
      await clearBadge(tabId);
      return true; // 既に注入済み
    }

    // CSS 注入
    await chrome.scripting.insertCSS({
      target: { tabId },
      files: ['src/ui/styles.css'],
    });

    // JS 注入（順序維持）。
    // 動的注入の対象は「カスタムドメイン DevOps」（verifyAzureDevOpsInTab で検証済み）と
    // 「CodeCommit 既知ドメインの SPA 遷移」のみ。サイト固有 extractor は URL から選ぶ
    // （extractorFileForUrl）。GitHub/SharePoint/Teams 用 extractor は含めない（無駄 parse 削減 +
    // 誤った extractor セットを __rfmd_initialized で正規注入より先に入れてしまう事故防止）。
    await chrome.scripting.executeScript({
      target: { tabId },
      files: [
        'src/shared/ui-localizer.js',
        'src/lib/site_detector.js',
        'src/lib/markdown_builder.js',
        'src/lib/clipboard.js',
        'src/lib/fetch_utils.js',
        extractorFileForUrl(url),
        'src/ui/button_injector.js',
        'src/content_script.js',
      ],
    });
    await clearBadge(tabId);
    return true;
  } catch (e) {
    // 想定外のエラー（パーミッションは事前チェック済みなのでこちらは別の理由）
    console.debug('[ReviewForMD] Injection failed:', e?.message || e);
    // 念のためバッジ表示（ユーザーに状況を見せる）
    if (canRequestPermission) await showNeedPermissionBadge(tabId);
    return false;
  }
}

// ── webNavigation によるSPA遷移検出 ──

/**
 * onHistoryStateUpdated の重複発火ガード。
 * 同一タブ・同一 URL に対して短時間内に複数回 inject が走るのを抑止する。
 * onCompleted には掛けない（DOM 描画前の検証失敗の直後でも、読み込み完了時に必ず再試行する）。
 * MV3 SW は短命 (idle 30s) のため完全な永続化はできないが、1 ナビゲーションの範囲では有効。
 */
const _recentInjection = new Map(); // tabId → { url, ts }
const INJECT_DEBOUNCE_MS = 500;
function _shouldInject(tabId, url) {
  const rec = _recentInjection.get(tabId);
  const now = Date.now();
  if (rec && rec.url === url && now - rec.ts < INJECT_DEBOUNCE_MS) return false;
  _recentInjection.set(tabId, { url, ts: now });
  // タブ閉鎖時のリークを抑えるため、古いエントリは定期的に掃除
  if (_recentInjection.size > 50) {
    const cutoff = now - INJECT_DEBOUNCE_MS * 10;
    for (const [k, v] of _recentInjection) {
      if (v.ts < cutoff) _recentInjection.delete(k);
    }
  }
  return true;
}

/** URL フィルタ: 対象ページに該当するパスパターンのみ Service Worker を起動 */
const NAV_URL_FILTERS = {
  url: [
    { urlMatches: '.*/pull/\\d+.*' },                  // GitHub PR 詳細
    { urlMatches: '.*/_git/[^/]+/pull[Rr]equest/\\d+.*' }, // Azure DevOps PR 詳細
    { urlMatches: '^https?://[^/]+/([^/?#]+/[^/?#]+/)?pulls([/?#].*)?$' }, // GitHub PR 一覧
    { urlMatches: '.*/_git/[^/]+/pullrequests(\\?.*)?$' }, // Azure DevOps PR 一覧
    { urlMatches: '.*/codesuite/codecommit/repositories/[^/]+/pull-requests/\\d+.*' }, // AWS CodeCommit PR 詳細
    { urlMatches: '.*/[Ss]tream\\.aspx.*' },            // SharePoint Stream
  ],
};

chrome.webNavigation.onHistoryStateUpdated.addListener(async (details) => {
  if (details.frameId !== 0) return; // メインフレームのみ
  if (!isTargetPageUrl(details.url)) return;
  if (isKnownDomain(details.url)) {
    // 既知ドメインは静的注入済みのはずなので、再初期化メッセージを送る。
    // コンテンツスクリプト未ロード時（PR 一覧→PR 詳細への SPA 遷移等）は
    // メッセージ送信が失敗するため、動的注入にフォールバックする。
    try {
      await chrome.tabs.sendMessage(details.tabId, { type: 'rfmd:navigate' });
    } catch {
      // メッセージ未達 = コンテンツスクリプト未ロード。
      // injectContentScripts は URL に応じた extractor を選んで注入する（extractorFileForUrl）。
      // DevOps 既知ドメイン、または別サービスから SPA 遷移してきた CodeCommit PR のみ対象。
      // GitHub / SharePoint は manifest の静的注入に委ねる（誤った extractor セットを注入し
      // __rfmd_initialized で正規注入を阻害しないため）。
      if (isDevOpsKnownDomain(details.url) || isCodeCommitKnownDomain(details.url)) {
        await injectContentScripts(details.tabId, details.url);
      }
    }
  } else {
    // カスタムドメイン → 動的注入
    // History API の連続呼び出しで何度も注入しないよう間引く
    if (!_shouldInject(details.tabId, details.url)) return;
    await injectContentScripts(details.tabId, details.url);
  }
}, NAV_URL_FILTERS);

// タブ更新時にも検出（フルリロード時）
chrome.webNavigation.onCompleted.addListener((details) => {
  if (details.frameId !== 0) return;
  if (!isTargetPageUrl(details.url)) return;
  if (isKnownDomain(details.url)) return;
  // onHistoryStateUpdated と重なって二重に注入されても、各ファイルの再実行防止で無害。
  injectContentScripts(details.tabId, details.url);
}, NAV_URL_FILTERS);

// 拡張の更新後に保存済みの言語辞書が古いままにならないよう、インストール・更新時に作り直す。
chrome.runtime.onInstalled.addListener(async () => {
  try {
    await Localizer.ready;
    await Localizer.ensureFresh();
  } catch (e) {
    console.debug('[ReviewForMD] Localizer.ensureFresh failed:', e?.message || e);
  }
});

// popup / content script から「権限取得後に注入してね」リクエストを受信。
// セキュリティ:
// 1. sender.id が拡張自身と一致することを検証 (外部拡張からの spoofing を遮断)
// 2. sender.tab がある場合は信頼できる送信元として優先使用。
//    悪意ある content script が他タブの tabId を指定して注入を試みる攻撃を防ぐ。
//    popup からのメッセージには sender.tab が無いので、その場合のみ msg.tabId を採用。
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === 'rfmd:request-injection') {
    // 外部拡張からの spoof リクエストを弾く。sender.id は拡張のメッセージング送信元 ID で、
    // 自拡張内の content script / popup なら chrome.runtime.id と一致する。
    // sender.id が空文字や undefined のケース（偽値）でも必ず弾く。
    // `sender.id && sender.id !== id` だと sender.id が空文字のとき && が false を返し
    // チェックをスキップするため、allowlist 的に "一致しない全て" を拒否する形式にする。
    if (sender.id !== chrome.runtime.id) {
      sendResponse({ ok: false, error: 'forbidden' });
      return;
    }
    const tabId = sender.tab?.id ?? msg.tabId;
    if (!tabId) {
      sendResponse({ ok: false, error: 'no tabId' });
      return;
    }
    const url = sender.tab?.url ?? msg.url;
    injectContentScripts(tabId, url).then((ok) => sendResponse({ ok }));
    return true; // 非同期 sendResponse
  }
});
