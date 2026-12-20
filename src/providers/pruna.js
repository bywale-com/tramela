// Pruna P-API client (docs.api.pruna.ai). Async workflow only (PRD v0.3 E2).
// Never logs or returns the API key, file URLs or delivery URLs (DATA-MODEL v0.3 §9).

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

const trim = (s, n = 500) => (typeof s === 'string' ? s.slice(0, n) : s);

/** Keeps only the fields DATA-MODEL v0.3 §9 allows. */
export function redactStatus(body = {}) {
  const m = body.moderation;
  return {
    status: body.status ?? null,
    status_code: body.status_code ?? null,
    message: trim(body.message ?? null),
    error: trim(body.error ?? null),
    moderation: m ? { blocked: !!m.blocked, phase: m.phase ?? null, categories: Array.isArray(m.categories) ? m.categories.slice(0, 10) : [], can_disable: !!m.can_disable } : null,
  };
}

/** Maps a finished-but-failed status body to a Tramela failure (PRD v0.3 V6). */
export function mapFailure(body) {
  const d = redactStatus(body);
  if (d.status === 'canceled' || d.status_code === 499) return { code: 'provider_canceled', message: 'The Pruna job was canceled.', detail: d };
  if (d.moderation?.blocked || d.status_code === 422) {
    const cats = d.moderation?.categories?.length ? d.moderation.categories.join(', ') : 'content policy';
    return { code: 'provider_blocked', message: `Blocked by Pruna's safety filter (${cats}). Change the inputs before retrying.`, detail: d };
  }
  if (d.status_code === 400) return { code: 'provider_input_rejected', message: `Pruna rejected the input: ${d.error || d.message || 'invalid input'}.`, detail: d };
  if (d.status_code === 503) return { code: 'provider_unavailable', message: 'Pruna content moderation was unavailable. Retry later.', detail: d };
  return { code: 'provider_failed', message: `Pruna reported a failure: ${d.error || d.message || 'unknown error'}.`, detail: d };
}

export function createPrunaClient({ baseUrl, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 120_000 }) {
  const headers = (extra = {}) => ({ apikey: apiKey, ...extra });

  async function call(method, path, { body, extraHeaders, timeout = timeoutMs } = {}) {
    const url = path.startsWith('http') ? path : `${baseUrl}${path}`;
    if (!url.startsWith(baseUrl + '/')) throw new ProviderError('provider_failed', 'Refusing to call a URL outside the configured Pruna base URL.', { definitive: true });
    let res;
    try {
      res = await fetchImpl(url, { method, headers: headers(extraHeaders), body, signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      const err = new ProviderError('provider_network', `Could not reach Pruna (${e.name === 'TimeoutError' ? 'timeout' : e.cause?.code || e.name}).`, { retryable: true });
      err.network = true;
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
    /** POST /v1/files → { id }. Free, safe to repeat. */
    async uploadFile(bytes, filename, mediaType) {
      const form = new FormData();
      form.append('content', new Blob([bytes], { type: mediaType }), filename);
      const res = await call('POST', '/v1/files', { body: form, timeout: 10 * 60_000 });
      authCheck(res);
      const body = await json(res);
      if (!res.ok || !body.id) throw new ProviderError('provider_upload_failed', `Upload to Pruna failed (HTTP ${res.status}).`, { retryable: res.status >= 500 || res.status === 429, definitive: true, detail: redactStatus(body) });
      return { id: body.id, url: body.urls?.get ?? `${baseUrl}/v1/files/${body.id}` };
    },

    /**
     * POST /v1/predictions (async). Returns { id }.
     * Throws ProviderError with definitive=true only when Pruna certainly did not create a prediction.
     */
    async createPrediction(model, input) {
      let res;
      try {
        res = await call('POST', '/v1/predictions', { body: JSON.stringify({ input }), extraHeaders: { Model: model, 'Content-Type': 'application/json' }, timeout: 60_000 });
      } catch (e) {
        if (e.network) throw new ProviderError('provider_submit_unknown', 'Lost contact with Pruna while starting the job; it may or may not have started. Check the Pruna dashboard before retrying.', { definitive: false });
        throw e;
      }
      authCheck(res);
      const body = await json(res);
      if (res.status === 201 || res.status === 200) {
        if (body.id) return { id: body.id };
        if (body.status === 'failed') throw Object.assign(new ProviderError(mapFailure(body).code, mapFailure(body).message, { definitive: false, detail: mapFailure(body).detail }));
        throw new ProviderError('provider_submit_unknown', 'Pruna accepted the request but returned no job id.', { definitive: false });
      }
      if (res.status === 422) { const f = mapFailure({ ...body, status_code: 422 }); throw new ProviderError(f.code, f.message, { definitive: true, detail: f.detail }); }
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
        const f = mapFailure({ ...body, status_code: 400 });
        throw new ProviderError('provider_input_rejected', f.message, { definitive: true, detail: f.detail });
      }
      if (res.status === 429) throw new ProviderError('provider_unavailable', 'Pruna rate-limited the request.', { definitive: true });
      throw new ProviderError('provider_submit_unknown', `Pruna answered HTTP ${res.status} while starting the job; it may or may not have started.`, { definitive: false, detail: redactStatus(body) });
    },

    /** GET /v1/predictions/status/:id → { status, done, generationUrl?, failure?, detail } */
    async getStatus(id) {
      const res = await call('GET', `/v1/predictions/status/${encodeURIComponent(id)}`, { timeout: 30_000 });
      authCheck(res);
      const body = await json(res);
      if (res.status === 404) throw new ProviderError('provider_failed', 'Pruna no longer knows this job.', { detail: redactStatus(body) });
      if (!res.ok) throw new ProviderError('provider_network', `Pruna status returned HTTP ${res.status}.`, { retryable: true });
      const status = body.status ?? 'unknown';
      if (status === 'succeeded') return { status, done: true, generationUrl: body.generation_url, detail: redactStatus(body) };
      if (status === 'failed' || status === 'canceled') return { status, done: true, failure: mapFailure(body), detail: redactStatus(body) };
      return { status, done: false, detail: redactStatus(body) };
    },

    /** Downloads the result bytes from the delivery URL (only from the configured base URL). */
    async download(generationUrl) {
      const res = await call('GET', generationUrl, { timeout: 10 * 60_000 });
      authCheck(res);
      if (!res.ok) throw new ProviderError('provider_download_failed', `Downloading the Pruna result failed (HTTP ${res.status}).`, { retryable: true });
      return Buffer.from(await res.arrayBuffer());
    },
  };
}
