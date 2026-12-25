/**
 * Fetch ユーティリティモジュール（全 Extractor 共有）
 *
 * _fetchWithTimeout と TIMEOUT_MS は github_extractor / devops_extractor /
 * sharepoint_extractor の 3 ファイルで同一実装されていた (DRY 違反) ため、
 * このモジュールに集約する。
 *
 * manifest.json の content_scripts では各 extractor より前にロードされる。
 * service_worker.js の動的注入リストにも追加済み。
 */
var RfmdFetch = RfmdFetch || (() => {
  /** 個別 fetch のタイムアウト (ms)。サーバー無応答時の UI フリーズ上限。 */
  const TIMEOUT_MS = 30000;

  /** 429 / 503 / ネットワークエラーの後、再試行するまでの待ち時間 (ms)。 */
  const RETRY_DELAY_MS = 400;

  /**
   * fetch と本文の読み取りを、再試行を含めて全体で 1 つのタイムアウト内で実行する。
   * GET は 429 / 503 / ネットワークエラーのときだけ 1 回再試行する。
   * 失敗応答の本文はここで解放し、body は null にする。
   * @template T
   * @param {string} url
   * @param {RequestInit} options
   * @param {(response: Response) => Promise<T>} read
   * @returns {Promise<{ response: Response, body: T | null }>}
   */
  async function _request(url, options, read) {
    const isGet = (options.method || 'GET').toUpperCase() === 'GET';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      for (let attempt = 0; ; attempt++) {
        const canRetry = isGet && attempt === 0;
        try {
          const response = await fetch(url, { ...options, signal: controller.signal });
          if (response.ok) return { response, body: await read(response) };
          try { await response.body?.cancel(); } catch { /* 既に閉じている等 */ }
          if (!canRetry || (response.status !== 429 && response.status !== 503)) {
            return { response, body: null };
          }
        } catch (e) {
          // 中止と JSON 解析エラーは、再試行しても待ちが延びるだけなのでそのまま投げる。
          if (!canRetry || controller.signal.aborted || e?.name === 'SyntaxError') throw e;
        }
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 成功レスポンスの text 本文までタイムアウト対象にする。
   * @param {string} url
   * @param {RequestInit} [options]
   * @returns {Promise<{ response: Response, text: string }>}
   */
  async function withText(url, options = {}) {
    const { response, body } = await _request(url, options, (res) => res.text());
    return { response, text: body ?? '' };
  }

  /**
   * 成功レスポンスの JSON 本文までタイムアウト対象にする。
   * @param {string} url
   * @param {RequestInit} [options]
   * @returns {Promise<{ response: Response, json: any }>}
   */
  async function withJson(url, options = {}) {
    const { response, body } = await _request(url, options, (res) => res.json());
    return { response, json: body };
  }

  return { withText, withJson, TIMEOUT_MS };
})();
