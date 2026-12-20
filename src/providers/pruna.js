// Pruna P-API client (docs.api.pruna.ai). Async workflow only (PRD v0.3 E2).
// Hardening (DATA-MODEL v0.3 §9):
//  - Never logs or returns the API key, file URLs or delivery URLs.
//  - Keeps only allowlisted, structured fields from Pruna responses (a known status, a numeric status
//    code, moderation categories matching a safe pattern). Upstream free text (message, error,
//    detail) is never stored or shown; every error message here is written locally.
//  - Authenticated requests go only to the configured origin and path, and redirects are never
//    followed (a redirect is an error).

export class ProviderError extends Error {
  /**
   * @param {string} code  Tramela provider error code
   * @param {object} opts  { definitive: true if Pruna certainly did not start (and will not bill) the work, retryable, detail }
   */
  constructor(code, message, { definitive = false, retryable = false, detail = {} } = {}) {
    super(message);
    this.code = code;
    this.definitive = definitive;
    this.retryable = retryable;
    this.detail = detail;
  }
}

const STATUSES = new Set(['starting', 'processing', 'succeeded', 'failed', 'canceled']);
const MOD_PHASES = new Set(['input', 'output']);
const CATEGORY_RE = /^[a-z][a-z0-9_]{0,39}$/;
// Pruna file ids contain a dot (observed live, 20 Dec 2026). Allow dots, but no leading dot and no "..",
// so an id can never act as a path segment like "." or "..".
export const ID_RE = /^(?!.*\.\.)[A-Za-z0-9_-][A-Za-z0-9._-]{0,159}$/;

const safeStatus = (s) => (typeof s === 'string' && STATUSES.has(s) ? s : 'unknown');
const safeCode = (c) => (Number.isInteger(c) && c >= 100 && c <= 599 ? c : null);

/** Keeps only allowlisted structured fields. No upstream free text survives. */
export function redactStatus(body = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const m = b.moderation && typeof b.moderation === 'object' ? b.moderation : null;
  return {
    status: safeStatus(b.status),
    status_code: safeCode(b.status_code),
    moderation: m ? {
      blocked: m.blocked === true,
      phase: MOD_PHASES.has(m.phase) ? m.phase : null,
      categories: Array.isArray(m.categories)
        ? [...new Set(m.categories.filter((c) => typeof c === 'string').map((c) => c.toLowerCase()).filter((c) => CATEGORY_RE.test(c)))].slice(0, 10)
        : [],
      can_disable: m.can_disable === true,
    } : null,
  };
}

/** Maps a finished-but-failed status body to a Tramela failure with local copy (PRD v0.3 V6). */
export function mapFailure(body) {
  const d = redactStatus(body);
  if (d.status === 'canceled' || d.status_code === 499) return { code: 'provider_canceled', message: 'The Pruna job was canceled.', detail: d };
  if (d.moderation?.blocked || d.status_code === 422) {
    const cats = d.moderation?.categories?.length ? ` (${d.moderation.categories.join(', ')})` : '';
    return { code: 'provider_blocked', message: `Blocked by Pruna's safety filter${cats}. Change the inputs before retrying.`, detail: d };
  }
  if (d.status_code === 400) return { code: 'provider_input_rejected', message: 'Pruna rejected the input. Check the clip (MP4 or MOV, 1–120 s) and the reference images.', detail: d };
  if (d.status_code === 503) return { code: 'provider_unavailable', message: 'Pruna content moderation was unavailable. Retry later.', detail: d };
  return { code: 'provider_failed', message: `Pruna reported a failure${d.status_code ? ` (status ${d.status_code})` : ''}.`, detail: d };
}

function networkKind(e) {
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return 'timeout';
  const c = e?.cause?.code;
  if (c === 'ENOTFOUND' || c === 'EAI_AGAIN') return 'DNS lookup failed';
  if (typeof c === 'string' && /^(ECONN|EPIPE|ETIMEDOUT|UND_ERR)/.test(c)) return 'connection failed';
  return 'network error';
}

export function createPrunaClient({ baseUrl, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 120_000 }) {
  const base = new URL(baseUrl);
  const local = base.hostname === '127.0.0.1' || base.hostname === 'localhost';
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && local)) throw new Error('Pruna base URL must be https (http only for localhost tests).');
  if (base.username || base.password || base.search || base.hash) throw new Error('Pruna base URL must not carry credentials, a query or a fragment.');
  const basePath = base.pathname.replace(/\/+$/, '');
  const endpoint = (p) => `${base.origin}${basePath}${p}`;

  /** True only for absolute URLs on the configured origin and path, without credentials. */
  function onBase(urlStr) {
    if (typeof urlStr !== 'string' || urlStr.length > 4096) return false;
    let u;
    try { u = new URL(urlStr); } catch { return false; }
    return u.origin === base.origin && !u.username && !u.password && u.pathname.startsWith(`${basePath}/`);
  }

  async function call(method, url, { body, extraHeaders, timeout = timeoutMs } = {}) {
    if (!onBase(url)) throw new ProviderError('provider_unsafe_url', 'Refusing to send the API key outside the configured Pruna API.', { definitive: true });
    let res;
    try {
      res = await fetchImpl(url, { method, headers: { apikey: apiKey, ...extraHeaders }, body, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      const err = new ProviderError('provider_network', `Could not reach Pruna (${networkKind(e)}).`, { retryable: true });
      err.network = true;
      throw err;
    }
    if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
      try { await res.body?.cancel(); } catch { /* ignore */ }
      const err = new ProviderError('provider_redirect_refused', 'Pruna answered with a redirect, which Tramela does not follow.', { definitive: false });
      err.redirect = true;
      throw err;
    }
    return res;
  }

  async function json(res) {
    try { return await res.json(); } catch { return {}; }
  }

  function authCheck(res) {
    if (res.status === 401 || res.status === 403) {
      throw new ProviderError('provider_auth_failed', 'Pruna rejected the API key (check PRUNA_API_KEY and the account).', { definitive: true });
    }
  }

  return {
    /** POST /v1/files → { id, url }. Free, safe to repeat. */
    async uploadFile(bytes, filename, mediaType) {
      const form = new FormData();
      form.append('content', new Blob([bytes], { type: mediaType }), filename);
      let res;
      try {
        res = await call('POST', endpoint('/v1/files'), { body: form, timeout: 10 * 60_000 });
      } catch (e) {
        if (e.redirect) throw new ProviderError('provider_upload_failed', 'Upload to Pruna was redirected; Tramela does not follow redirects.', { definitive: true });
        throw e;
      }
      authCheck(res);
      const body = await json(res);
      if (!res.ok || typeof body.id !== 'string' || !ID_RE.test(body.id)) {
        throw new ProviderError('provider_upload_failed', `Upload to Pruna failed (HTTP ${res.status}).`, { retryable: res.status >= 500 || res.status === 429, definitive: true });
      }
      // The file URL is only passed back to Pruna as model input. Keep it on the configured API.
      const got = body.urls?.get;
      return { id: body.id, url: onBase(got) ? got : endpoint(`/v1/files/${body.id}`) };
    },

    /**
     * POST /v1/predictions (async). Returns { id }.
     * Throws ProviderError with definitive=true only when Pruna certainly did not create a prediction.
     */
    async createPrediction(model, input) {
      let res;
      try {
        res = await call('POST', endpoint('/v1/predictions'), { body: JSON.stringify({ input }), extraHeaders: { Model: model, 'Content-Type': 'application/json' }, timeout: 60_000 });
      } catch (e) {
        if (e.network || e.redirect) {
          throw new ProviderError('provider_submit_unknown', "Tramela can't tell whether Pruna started this job. Check the Pruna dashboard before retrying to avoid paying twice.", { definitive: false });
        }
        throw e;
      }
      authCheck(res);
      const body = await json(res);
      if (res.status === 201 || res.status === 200) {
        if (typeof body.id === 'string' && ID_RE.test(body.id)) return { id: body.id };
        if (body.status === 'failed') { const f = mapFailure(body); throw new ProviderError(f.code, f.message, { definitive: false, detail: f.detail }); }
        throw new ProviderError('provider_submit_unknown', 'Pruna accepted the request but returned no usable job id. Check the Pruna dashboard before retrying to avoid paying twice.', { definitive: false });
      }
      if (res.status === 422) { const f = mapFailure({ ...body, status_code: 422 }); throw new ProviderError(f.code, f.message, { definitive: true, detail: f.detail }); }
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        const f = mapFailure({ ...body, status_code: 400 });
        throw new ProviderError('provider_input_rejected', f.message, { definitive: true, detail: f.detail });
      }
      if (res.status === 429) throw new ProviderError('provider_unavailable', 'Pruna rate-limited the request. Retry later.', { definitive: true });
      throw new ProviderError('provider_submit_unknown', `Pruna answered HTTP ${res.status} while starting the job; it may or may not have started. Check the Pruna dashboard before retrying to avoid paying twice.`, { definitive: false, detail: { status_code: safeCode(res.status) } });
    },

    /** GET /v1/predictions/status/:id → { status, done, generationUrl?, failure?, detail } */
    async getStatus(id) {
      if (!ID_RE.test(String(id))) throw new ProviderError('provider_failed', 'The stored prediction id is not valid.');
      let res;
      try {
        res = await call('GET', endpoint(`/v1/predictions/status/${id}`), { timeout: 30_000 });
      } catch (e) {
        if (e.redirect) throw new ProviderError('provider_failed', 'Pruna redirected the status request; Tramela does not follow redirects.');
        throw e;
      }
      authCheck(res);
      const body = await json(res);
      if (res.status === 404) throw new ProviderError('provider_failed', 'Pruna no longer knows this job.');
      if (!res.ok) throw new ProviderError('provider_network', `Pruna status returned HTTP ${res.status}.`, { retryable: true });
      const detail = redactStatus(body);
      if (detail.status === 'succeeded') {
        // Seen live on 20 Dec 2026: status "succeeded" with an error message and no generation_url.
        // The job ran (and may be billed), so this is a lost output that can be recovered by ID later, not a new request.
        if (body.generation_url === undefined || body.generation_url === null || body.generation_url === '') {
          return { status: detail.status, done: true, failure: { code: 'provider_output_lost', message: 'Pruna reported the job as succeeded but returned no result link. Do not resubmit; check the Pruna dashboard and recover this prediction by ID once the result is available.', detail }, detail };
        }
        if (!onBase(body.generation_url)) {
          return { status: detail.status, done: true, failure: { code: 'provider_failed', message: 'Pruna returned a result location outside the configured API; Tramela did not fetch it.', detail }, detail };
        }
        return { status: detail.status, done: true, generationUrl: body.generation_url, detail };
      }
      if (detail.status === 'failed' || detail.status === 'canceled') return { status: detail.status, done: true, failure: mapFailure(body), detail };
      return { status: detail.status, done: false, detail };
    },

    /** Downloads the result bytes from the delivery URL (only on the configured API; no redirects). */
    async download(generationUrl) {
      let res;
      try {
        res = await call('GET', generationUrl, { timeout: 10 * 60_000 });
      } catch (e) {
        if (e.redirect) throw new ProviderError('provider_download_failed', 'Pruna redirected the download; Tramela does not follow redirects.', { retryable: true });
        throw e;
      }
      authCheck(res);
      if (!res.ok) throw new ProviderError('provider_download_failed', `Downloading the Pruna result failed (HTTP ${res.status}).`, { retryable: true });
      return Buffer.from(await res.arrayBuffer());
    },
  };
}
