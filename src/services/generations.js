import { newId } from '../core/ids.js';
import { iso } from '../core/clock.js';
import { notFound, invalidState, TramelaError, validationFailed } from '../core/errors.js';
import { toMicros } from '../core/canonical.js';
import { tx } from '../store/db.js';
import { CAPABILITY } from '../capabilities/object-swap.js';
import { ID_RE } from '../providers/pruna.js';

const RECOVERABLE = ['provider_submit_unknown', 'provider_timeout', 'provider_output_lost', 'provider_network', 'provider_download_failed'];

export function createGenerations({ db, clock, config, assets, quotes, events, spend }) {
  const byId = db.prepare('SELECT * FROM generations WHERE workspace_id = ? AND id = ?');
  const byKey = db.prepare('SELECT * FROM generations WHERE workspace_id = ? AND idempotency_key = ?');
  const attemptsFor = db.prepare('SELECT * FROM attempts WHERE generation_id = ? ORDER BY number');
  const outputsFor = db.prepare("SELECT * FROM assets WHERE workspace_id = ? AND generation_id = ? ORDER BY kind DESC, created_at");
  const inputsFor = db.prepare('SELECT * FROM generation_inputs WHERE generation_id = ? ORDER BY role DESC, figure');

  function labelOf(ctx, assetId) {
    return assets.get(ctx, assetId)?.label ?? assetId;
  }

  function summary(ctx, row) {
    const request = JSON.parse(row.request_json);
    const source = assets.get(ctx, request.source_asset_id);
    const figureLabel = (key) => source?.metadata.figures?.find((f) => f.key === key)?.label ?? key;
    return {
      id: row.id,
      capability: row.capability,
      state: row.state,
      progress: row.progress,
      origin: row.origin,
      origin_client: row.origin_client,
      source: source ? { id: source.id, label: source.label, poster_url: source.poster_url } : null,
      summary: request.mappings
        .map((m) => (m.action === 'replace' ? `Replace ${figureLabel(m.figure)} with ${labelOf(ctx, m.reference_asset_id)}` : `Preserve ${figureLabel(m.figure)}`))
        .join(' · '),
      error: row.error_code ? { code: row.error_code, message: row.error_message } : null,
      attempt_count: row.attempt_count,
      engine: row.engine,
      live: !!row.live,
      resolution: row.resolution,
      estimated_cost: row.live ? JSON.parse(row.estimate_json).total : null,
      created_at: row.created_at,
      updated_at: row.updated_at,
      completed_at: row.completed_at,
    };
  }

  function view(ctx, row) {
    const src = assets.get(ctx, JSON.parse(row.request_json).source_asset_id);
    const figLabel = (k) => src?.metadata.figures?.find((f) => f.key === k)?.label ?? k;
    return {
      ...summary(ctx, row),
      quote_id: row.quote_id,
      request: JSON.parse(row.request_json),
      request_hash: row.request_hash,
      estimate: JSON.parse(row.estimate_json),
      idempotency_key_present: !!row.idempotency_key,
      inputs: inputsFor.all(row.id).map((i) => {
        const a = assets.get(ctx, i.asset_id);
        return { role: i.role, figure: i.figure || null, figure_label: i.figure ? figLabel(i.figure) : null, asset_id: i.asset_id, label: a?.label, sha256: a?.sha256, poster_url: a?.poster_url, content_url: a?.content_url };
      }),
      provider: providerView(row, attemptsFor.all(row.id).at(-1)),
      attempts: attemptsFor.all(row.id).map((a) => ({
        id: a.id,
        number: a.number,
        state: a.state,
        progress: a.progress,
        provider: a.provider,
        engine: a.engine,
        provider_phase: a.provider_phase,
        provider_status: a.provider_status,
        prediction_id: a.provider === 'pruna' ? a.provider_job_ref : null,
        estimated_cost: a.estimated_cost_micros ? (a.estimated_cost_micros / 1e6).toFixed(2) : null,
        started_at: a.started_at,
        finished_at: a.finished_at,
        error: a.error_code ? { code: a.error_code, message: a.error_message } : null,
      })),
      outputs: outputsFor.all(ctx.workspaceId, row.id).map((r) => {
        const a = assets.view(r);
        return { asset_id: a.id, kind: a.kind, label: a.label, media_type: a.media_type, byte_size: a.byte_size, sha256: a.sha256, attempt_id: a.attempt_id, uri: a.uri, content_url: a.content_url, poster_url: a.poster_url, is_mock: !row.live, ai_generated: !!row.live };
      }),
      events: events.listForGeneration(ctx.workspaceId, row.id),
    };
  }

  function providerView(row, a) {
    const est = JSON.parse(row.estimate_json);
    const detail = a ? JSON.parse(a.provider_detail_json || '{}') : {};
    return {
      engine: row.engine,
      live: !!row.live,
      model: row.provider_model ?? est.provider_model,
      resolution: row.resolution ?? est.resolution ?? null,
      prediction_id: a && a.provider === 'pruna' ? a.provider_job_ref : null,
      phase: a?.provider_phase ?? null,
      status: a?.provider_status ?? null,
      submitted_at: a?.provider_submitted_at ?? null,
      estimated_cost_usd: row.live ? est.total : null,
      moderation: detail.moderation ?? null,
    };
  }

  function getRow(ctx, id) {
    const row = byId.get(ctx.workspaceId, id);
    if (!row) throw notFound('generation', id);
    return row;
  }

  return {
    get(ctx, id) {
      return view(ctx, getRow(ctx, id));
    },

    list(ctx, { limit = 50, origin, state } = {}) {
      const where = ['workspace_id = ?'];
      const args = [ctx.workspaceId];
      if (origin) { where.push('origin = ?'); args.push(origin); }
      if (state) { where.push('state = ?'); args.push(state); }
      const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
      return db.prepare(`SELECT * FROM generations WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ${n}`).all(...args).map((r) => summary(ctx, r));
    },

    /** Explicit submit against an approved quote (PRD §4 Submit). */
    submit(ctx, { quote_id, request, approved_total, idempotency_key } = {}) {
      const errs = [];
      if (typeof quote_id !== 'string' || !quote_id) errs.push({ field: 'quote_id', message: 'is required' });
      if (approved_total === undefined || approved_total === null) errs.push({ field: 'approved_total', message: 'is required (the estimate total you approve, e.g. "0.20")' });
      else if (toMicros(approved_total) === null) errs.push({ field: 'approved_total', message: 'must be a decimal amount like "0.20"' });
      if (idempotency_key !== undefined && idempotency_key !== null && (typeof idempotency_key !== 'string' || !idempotency_key.length || idempotency_key.length > 128)) {
        errs.push({ field: 'idempotency_key', message: 'must be a string of 1–128 characters' });
      }
      if (request === undefined) errs.push({ field: 'request', message: 'is required (the same request that was quoted)' });
      if (errs.length) throw validationFailed(errs);

      const key = idempotency_key || null;
      const { source, references, hash } = quotes.normalize(ctx, request);

      return tx(db, () => {
        const q = quotes.row(ctx, quote_id);
        if (!q) throw notFound('quote', quote_id);

        if (key) {
          const prior = byKey.get(ctx.workspaceId, key);
          if (prior && prior.quote_id !== q.id) {
            throw new TramelaError('idempotency_conflict', 'This idempotency key was already used for a different quote.', { status: 409 });
          }
        }
        if (hash !== q.request_hash) {
          throw new TramelaError('quote_mismatch', 'The request does not match the quoted request. Get a new estimate.', { status: 409 });
        }
        if (toMicros(approved_total) !== q.total_micros) {
          throw new TramelaError('estimate_mismatch', `The approved total does not match the estimate (${JSON.parse(q.estimate_json).total}). Get a new estimate.`, { status: 409 });
        }
        if (q.generation_id) {
          const existing = getRow(ctx, q.generation_id);
          events.record(ctx, { type: 'generation.deduplicated', generationId: existing.id, quoteId: q.id });
          return { generation: view(ctx, existing), deduplicated: true };
        }
        const now = clock.now();
        if (now >= Date.parse(q.expires_at)) {
          throw new TramelaError('quote_expired', 'This estimate has expired. Get a new estimate.', { status: 409 });
        }

        const est = JSON.parse(q.estimate_json);
        if (est.live) spend.check(ctx.workspaceId, q.total_micros);
        const genId = newId('gen');
        const ts = iso(now);
        db.prepare(`INSERT INTO generations (id, workspace_id, capability, quote_id, request_json, request_hash, estimate_json, approved_total_micros, idempotency_key, state, progress, origin, origin_client, attempt_count, created_at, updated_at, engine, live, provider_model, resolution)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?, 1, ?, ?, ?, ?, ?, ?)`)
          .run(genId, ctx.workspaceId, CAPABILITY, q.id, q.request_json, q.request_hash, q.estimate_json, q.total_micros, key, ctx.surface, ctx.client, ts, ts,
            est.engine ?? 'mock', est.live ? 1 : 0, est.provider_model, est.resolution ?? null);
        const addInput = db.prepare('INSERT INTO generation_inputs (generation_id, asset_id, role, figure) VALUES (?, ?, ?, ?)');
        addInput.run(genId, source.id, 'source', '');
        for (const r of references) addInput.run(genId, r.asset.id, 'reference', r.figure);
        insertAttempt(genId, 1, now, est);
        const consumed = db.prepare('UPDATE quotes SET generation_id = ?, consumed_at = ? WHERE id = ? AND generation_id IS NULL').run(genId, ts, q.id);
        if (consumed.changes !== 1) throw invalidState('Quote was consumed concurrently.');
        events.record(ctx, { type: 'generation.submitted', generationId: genId, quoteId: q.id, to: 'queued', detail: { approved_total: est.total, currency: est.currency, engine: est.engine ?? 'mock', live: !!est.live, request_hash: hash } });
        return { generation: view(ctx, getRow(ctx, genId)), deduplicated: false };
      });
    },

    recoverPrediction,

    /** Retry a failed generation: new attempt, same approval (PRD D5). */
    retry(ctx, id, { approved_total } = {}) {
      return tx(db, () => {
        const row = getRow(ctx, id);
        if (row.state === 'ready') throw invalidState('This generation is already ready; there is nothing to retry.');
        if (row.state !== 'failed') return { generation: view(ctx, row), deduplicated: true };
        const est = JSON.parse(row.estimate_json);
        if (row.live) {
          // Each live retry is a new Pruna charge: re-approval + budget check (PRD v0.3 V6, E4).
          if (approved_total === undefined || approved_total === null) {
            throw validationFailed([{ field: 'approved_total', message: `required to retry a live generation: approve the new charge of about $${est.total}` }]);
          }
          if (toMicros(approved_total) !== row.approved_total_micros) {
            throw new TramelaError('estimate_mismatch', `The approved total does not match the retry charge (${est.total}).`, { status: 409 });
          }
          spend.check(ctx.workspaceId, row.approved_total_micros);
        }
        const now = clock.now();
        const n = row.attempt_count + 1;
        const upd = db.prepare(`UPDATE generations SET state = 'queued', progress = 0, error_code = NULL, error_message = NULL, attempt_count = ?, updated_at = ?
          WHERE id = ? AND state = 'failed'`).run(n, iso(now), row.id);
        if (upd.changes !== 1) return { generation: view(ctx, getRow(ctx, id)), deduplicated: true };
        insertAttempt(row.id, n, now, est);
        events.record(ctx, { type: 'generation.retried', generationId: row.id, from: 'failed', to: 'queued', detail: { attempt: n, live: !!row.live, approved_total: row.live ? est.total : undefined } });
        return { generation: view(ctx, getRow(ctx, id)), deduplicated: false };
      });
    },
  };

  /**
   * Operator recovery (CLI only): re-attach a prediction that already exists at Pruna to the
   * latest failed live attempt, so the worker polls and downloads it. Never sends a create
   * request and never adds spend beyond the attempt's own ledger row (PRD v0.3 V11).
   */
  function recoverPrediction(ctx, id, predictionId) {
    if (typeof predictionId !== 'string' || (predictionId.length < 4 || !ID_RE.test(predictionId))) throw validationFailed([{ field: 'prediction_id', message: 'must be a Pruna prediction id' }]);
    return tx(db, () => {
      const row = getRow(ctx, id);
      if (!row.live) throw invalidState('Only live generations have Pruna predictions.');
      if (row.state !== 'failed') throw invalidState(`Generation is ${row.state}; only a failed live generation can be recovered.`);
      const a = attemptsFor.all(row.id).at(-1);
      // A job Pruna reported as succeeded whose result Tramela never fetched is also recoverable: re-polling
      // the same prediction costs nothing (the off-origin rule still applies on the next status read).
      const succeededUnfetched = a.error_code === 'provider_failed' && a.provider_status === 'succeeded' && a.provider_job_ref === predictionId;
      if (!RECOVERABLE.includes(a.error_code) && !succeededUnfetched) throw invalidState(`The last attempt failed with ${a.error_code}, which recovery does not apply to (${RECOVERABLE.join(', ')}).`);
      if (a.provider_job_ref && a.provider_job_ref !== predictionId) throw invalidState(`This attempt is already linked to prediction ${a.provider_job_ref}.`);
      const other = db.prepare('SELECT id FROM attempts WHERE provider_job_ref = ? AND id <> ?').get(predictionId, a.id);
      if (other) throw invalidState('That prediction is already linked to another attempt.');
      const now = clock.now();
      const detail = { ...JSON.parse(a.provider_detail_json || '{}'), recovered_at: iso(now), recovered_from: a.error_code };
      delete detail.succeeded_at;
      db.prepare(`UPDATE attempts SET state = 'running', provider_job_ref = ?, provider_phase = 'polling', provider_status = 'recovering', error_code = NULL, error_message = NULL,
          finished_at = NULL, lease_owner = NULL, lease_expires_at = NULL, next_poll_at = ?, provider_detail_json = ? WHERE id = ? AND state = 'failed'`)
        .run(predictionId, iso(now), JSON.stringify(detail), a.id);
      db.prepare("UPDATE spend_ledger SET status = 'committed', updated_at = ? WHERE attempt_id = ? AND status = 'released'").run(iso(now), a.id);
      db.prepare(`UPDATE generations SET state = 'running', error_code = NULL, error_message = NULL, updated_at = ? WHERE id = ? AND state = 'failed'`).run(iso(now), row.id);
      events.record(ctx, { type: 'provider.recovered', generationId: row.id, from: 'failed', to: 'running', detail: { attempt: a.number, prediction_id: predictionId, previous_error: a.error_code } });
      return view(ctx, getRow(ctx, id));
    });
  }

  function insertAttempt(genId, number, now, est) {
    const id = newId('att');
    const live = !!est?.live;
    db.prepare(`INSERT INTO attempts (id, generation_id, number, state, engine, provider, provider_job_ref, progress, not_before, created_at)
      VALUES (?, ?, ?, 'queued', ?, ?, ?, 0, ?, ?)`)
      .run(id, genId, number, est?.engine ?? 'mock', live ? est.provider : 'mock', live ? null : `mock-${id}`, iso(live ? now : now + config.mockQueueMs), iso(now));
    return id;
  }
}
