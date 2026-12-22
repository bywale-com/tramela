import { randomBytes } from 'node:crypto';
import { iso } from './core/clock.js';
import { newId } from './core/ids.js';
import { tx } from './store/db.js';
import { makeCtx } from './services/context.js';
import { MOCK_NOTICE } from './providers/mock.js';
import { ENGINES } from './engines/catalogue.js';
import { buildInstruction } from './capabilities/object-swap.js';
import { ProviderError } from './providers/pruna.js';

const UPLOAD_RETRIES = 3;
const EXT = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/**
 * Lease-based worker (DATA-MODEL v0.1 §8, v0.3 §7–8). Safe to run in more than
 * one process against the same data directory: every transition is a guarded
 * UPDATE that re-checks the lease owner.
 *
 * Mock attempts advance synchronously each tick. Live (Pruna) attempts advance
 * in async steps, one in flight per attempt, while the tick keeps renewing the lease.
 */
export function createWorker({ db, objects, clock, config, provider, pruna = null, spend = null, assets, events, label = 'worker', log = () => {} }) {
  const workerId = `${label}-${randomBytes(3).toString('hex')}`;
  let timer = null;
  let ticking = false;
  const inflight = new Map(); // attempt id -> promise

  const claimable = db.prepare(`SELECT a.*, g.workspace_id FROM attempts a JOIN generations g ON g.id = a.generation_id
    WHERE (a.state = 'queued' AND a.not_before <= ?) OR (a.state = 'running' AND (a.lease_expires_at IS NULL OR a.lease_expires_at < ?))
    ORDER BY a.created_at LIMIT 10`);
  const mine = db.prepare(`SELECT a.*, g.workspace_id FROM attempts a JOIN generations g ON g.id = a.generation_id
    WHERE a.state = 'running' AND a.lease_owner = ?`);
  const attemptById = db.prepare(`SELECT a.*, g.workspace_id FROM attempts a JOIN generations g ON g.id = a.generation_id WHERE a.id = ?`);
  const genById = db.prepare('SELECT * FROM generations WHERE id = ?');

  const ctxFor = (workspaceId) => makeCtx(workspaceId, 'worker', workerId);
  const stillMine = (id) => {
    const a = attemptById.get(id);
    return a && a.state === 'running' && a.lease_owner === workerId ? a : null;
  };

  function claim(now) {
    for (const a of claimable.all(iso(now), iso(now))) {
      tx(db, () => {
        const lease = iso(now + config.leaseMs);
        const ctx = ctxFor(a.workspace_id);
        if (a.state === 'queued') {
          const r = db.prepare(`UPDATE attempts SET state = 'running', lease_owner = ?, lease_expires_at = ?, started_at = ? WHERE id = ? AND state = 'queued'`)
            .run(workerId, lease, iso(now), a.id);
          if (r.changes !== 1) return;
          db.prepare(`UPDATE generations SET state = 'running', updated_at = ? WHERE id = ? AND state = 'queued'`).run(iso(now), a.generation_id);
          events.record(ctx, { type: 'attempt.started', generationId: a.generation_id, from: 'queued', to: 'running', detail: { attempt: a.number, engine: a.engine } });
        } else {
          const r = db.prepare(`UPDATE attempts SET lease_owner = ?, lease_expires_at = ? WHERE id = ? AND state = 'running' AND (lease_expires_at IS NULL OR lease_expires_at < ?)`)
            .run(workerId, lease, a.id, iso(now));
          if (r.changes !== 1) return;
          events.record(ctx, { type: 'worker.recovered_lease', generationId: a.generation_id, detail: { attempt: a.number, previous_owner: a.lease_owner, provider_phase: a.provider_phase } });
        }
      });
    }
  }

  // ---------- shared terminal transitions ----------
  function failAttempt(a, code, message, now, detail = null) {
    const ctx = ctxFor(a.workspace_id);
    let applied = false;
    tx(db, () => {
      const r = db.prepare(`UPDATE attempts SET state = 'failed', error_code = ?, error_message = ?, finished_at = ?, lease_owner = NULL, lease_expires_at = NULL,
          provider_detail_json = COALESCE(?, provider_detail_json), next_poll_at = NULL
        WHERE id = ? AND lease_owner = ? AND state = 'running'`).run(code, message, iso(now), detail ? JSON.stringify(detail) : null, a.id, workerId);
      if (r.changes !== 1) return;
      db.prepare(`UPDATE generations SET state = 'failed', error_code = ?, error_message = ?, updated_at = ? WHERE id = ? AND state = 'running'`)
        .run(code, message, iso(now), a.generation_id);
      events.record(ctx, { type: 'attempt.failed', generationId: a.generation_id, from: 'running', to: 'failed', detail: { attempt: a.number, code, ...(detail?.moderation ? { categories: detail.moderation.categories } : {}) } });
      applied = true;
    });
    if (applied) log(`generation ${a.generation_id} attempt ${a.number} failed: ${code}`);
    return applied;
  }

  function storeOutputs(a, gen, { video, poster, manifest }, labels, rights, meta, now, extraEvent = {}) {
    const ctx = ctxFor(a.workspace_id);
    const base = `ws/${gen.workspace_id}/generations/${gen.id}/attempt-${a.number}`;
    // Bytes first (deterministic keys, so a crash here is harmless), then records.
    const v = objects.put(`${base}/output.mp4`, video);
    if (poster) objects.put(`${base}/poster.png`, poster);
    const m = objects.put(`${base}/manifest.json`, manifest);
    let applied = false;
    tx(db, () => {
      const r = db.prepare(`UPDATE attempts SET state = 'succeeded', progress = 100, finished_at = ?, lease_owner = NULL, lease_expires_at = NULL, next_poll_at = NULL,
          provider_phase = CASE WHEN provider_phase IS NULL THEN NULL ELSE 'done' END
        WHERE id = ? AND lease_owner = ? AND state = 'running'`).run(iso(now), a.id, workerId);
      if (r.changes !== 1) return;
      const add = db.prepare(`INSERT INTO assets (id, workspace_id, kind, label, media_type, byte_size, sha256, storage_key, poster_key, origin, rights, metadata_json, generation_id, attempt_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'generation', ?, ?, ?, ?, ?)`);
      const metaJson = JSON.stringify(meta);
      add.run(newId('ast'), gen.workspace_id, 'output_video', labels.video, 'video/mp4', v.byte_size, v.sha256, `${base}/output.mp4`, poster ? `${base}/poster.png` : null, rights, metaJson, gen.id, a.id, iso(now));
      add.run(newId('ast'), gen.workspace_id, 'output_manifest', labels.manifest, 'application/json', m.byte_size, m.sha256, `${base}/manifest.json`, null, rights, metaJson, gen.id, a.id, iso(now));
      db.prepare(`UPDATE generations SET state = 'ready', progress = 100, completed_at = ?, updated_at = ?, error_code = NULL, error_message = NULL WHERE id = ? AND state = 'running'`)
        .run(iso(now), iso(now), gen.id);
      events.record(ctx, { type: 'attempt.succeeded', generationId: gen.id, from: 'running', to: 'ready', detail: { attempt: a.number, output_sha256: v.sha256, ...extraEvent } });
      applied = true;
    });
    if (applied) log(`generation ${gen.id} ready (attempt ${a.number})`);
    return applied;
  }

  const inputsFor = (ctx, genId) => db.prepare('SELECT * FROM generation_inputs WHERE generation_id = ? ORDER BY role DESC, figure').all(genId)
    .map((i) => ({ ...i, sha256: assets.get(ctx, i.asset_id)?.sha256 }));

  // ---------- mock ----------
  function mockStep(a, now) {
    const ctx = ctxFor(a.workspace_id);
    const gen = genById.get(a.generation_id);
    const request = JSON.parse(gen.request_json);
    const source = assets.get(ctx, request.source_asset_id);
    const step = provider.advance({ attempt: a, source, now });
    if (step.status === 'running') {
      tx(db, () => {
        db.prepare(`UPDATE attempts SET progress = ?, lease_expires_at = ? WHERE id = ? AND lease_owner = ? AND state = 'running'`)
          .run(step.progress, iso(now + config.leaseMs), a.id, workerId);
        db.prepare(`UPDATE generations SET progress = ?, updated_at = ? WHERE id = ? AND state = 'running' AND progress <> ?`)
          .run(step.progress, iso(now), gen.id, step.progress);
      });
    } else if (step.status === 'failed') {
      failAttempt(a, step.code, step.message, now);
    } else {
      const out = provider.produce({ generation: gen, attempt: a, inputs: inputsFor(ctx, gen.id) });
      storeOutputs(a, gen, out, { video: 'Mock output video', manifest: 'Mock output manifest' }, 'mock_output_cc0', { is_mock: true, notice: MOCK_NOTICE }, now);
    }
  }

  // ---------- live (Pruna) ----------
  function setPhase(a, fields, now) {
    const sets = Object.keys(fields).map((k) => `${k} = ?`).join(', ');
    const r = db.prepare(`UPDATE attempts SET ${sets}, lease_expires_at = ? WHERE id = ? AND lease_owner = ? AND state = 'running'`)
      .run(...Object.values(fields), iso(now + config.leaseMs), a.id, workerId);
    return r.changes === 1;
  }

  async function liveStep(a0) {
    let a = stillMine(a0.id);
    if (!a) return;
    const now = () => clock.now();
    const ctx = ctxFor(a.workspace_id);
    const gen = genById.get(a.generation_id);
    const engine = ENGINES[a.engine];
    if (!pruna || !engine || engine.provider !== 'pruna') {
      failAttempt(a, 'live_not_configured', 'This attempt needs the Pruna provider, which is not configured in this process.', now());
      return;
    }
    const detail = JSON.parse(a.provider_detail_json || '{}');

    // Recovery: a create call was (maybe) sent and its outcome was never recorded. Never re-send (PRD v0.3 E3).
    if (a.provider_phase === 'submitting' && !a.provider_job_ref) {
      failAttempt(a, 'provider_submit_unknown', "Tramela can't tell whether Pruna started this job (the process stopped mid-request). Check the Pruna dashboard before retrying to avoid paying twice.", now());
      return;
    }

    if (!a.provider_phase || a.provider_phase === 'uploading') {
      if (a.next_poll_at && Date.parse(a.next_poll_at) > now()) return;
      if (!a.provider_phase) {
        setPhase(a, { provider_phase: 'uploading' }, now());
        events.record(ctx, { type: 'provider.uploading', generationId: gen.id, detail: { attempt: a.number, engine: engine.id } });
      }
      const request = JSON.parse(gen.request_json);
      const source = assets.get(ctx, request.source_asset_id);
      const refs = request.mappings.filter((m) => m.action === 'replace').map((m) => ({ figure: m.figure, asset: assets.get(ctx, m.reference_asset_id) }));
      const est = JSON.parse(gen.estimate_json);
      let files;
      try {
        files = [];
        for (const [role, asset, figure] of [['source', source, null], ...refs.map((r) => ['reference', r.asset, r.figure])]) {
          const { bytes } = assets.readBytes(ctx, asset.id);
          const up = await pruna.uploadFile(bytes, `${role}-${asset.id}.${EXT[asset.media_type] || 'bin'}`, asset.media_type);
          files.push({ asset_id: asset.id, role, figure, pruna_file_id: up.id, url: up.url });
        }
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        a = stillMine(a.id);
        if (!a) return;
        const tries = (detail.upload_tries ?? 0) + 1;
        if (e.retryable && tries < UPLOAD_RETRIES) {
          setPhase(a, { provider_detail_json: JSON.stringify({ ...detail, upload_tries: tries }), next_poll_at: iso(now() + 5000) }, now());
          return;
        }
        failAttempt(a, e.code === 'provider_auth_failed' ? e.code : 'provider_upload_failed', e.message, now());
        return;
      }

      // Commit spend + mark submitting in one transaction BEFORE the create call (DATA-MODEL v0.3 §2, §7).
      a = stillMine(a.id);
      if (!a) return;
      let budgetError = null;
      const committed = tx(db, () => {
        if (!stillMine(a.id)) return false;
        try { spend.check(a.workspace_id, gen.approved_total_micros); } catch (e) { budgetError = e; return false; }
        spend.commit({ workspaceId: a.workspace_id, attemptId: a.id, generationId: gen.id, engine, resolution: est.resolution, billableSeconds: est.billable_seconds, unitMicros: Math.round(Number(est.unit_price) * 1e6), estimatedMicros: gen.approved_total_micros });
        return setPhase(a, {
          provider_phase: 'submitting',
          provider_files_json: JSON.stringify(files.map(({ url, ...f }) => f)),
          provider_submitted_at: iso(now()),
          estimated_cost_micros: gen.approved_total_micros,
          next_poll_at: null,
        }, now());
      });
      if (budgetError) { failAttempt(a, budgetError.code, budgetError.message, now()); return; }
      if (!committed) return;

      const input = {
        video: files[0].url,
        images: files.slice(1).map((f) => f.url),
        resolution: est.resolution,
        instruction_prompt: buildInstruction(request, source),
        // PRD v0.3 §5: preserve.audio → save_audio: true, ignore_audio: false
        save_audio: request.preserve.audio !== false,
        ignore_audio: false,
        ...(request.seed !== undefined ? { seed: request.seed } : {}),
      };
      let created;
      try {
        created = await pruna.createPrediction(engine.model, input);
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        if (e.definitive) spend.release(a.id);
        failAttempt(a, e.code, e.message, now(), e.detail && Object.keys(e.detail).length ? e.detail : null);
        return;
      }
      a = attemptById.get(a.id);
      tx(db, () => {
        // Record the prediction id even if the lease moved meanwhile: it is the only link to the charge.
        db.prepare(`UPDATE attempts SET provider_job_ref = ?, provider_phase = 'polling', provider_status = 'starting', next_poll_at = ?,
            provider_detail_json = ? WHERE id = ? AND provider_job_ref IS NULL`)
          .run(created.id, iso(now() + config.prunaPollMs), JSON.stringify({ instruction_prompt: input.instruction_prompt }), a.id);
        events.record(ctx, { type: 'provider.submitted', generationId: gen.id, detail: { attempt: a.number, engine: engine.id, prediction_id: created.id, estimated_cost_usd: est.total } });
      });
      log(`generation ${gen.id} attempt ${a.number} submitted to Pruna (${engine.model}, prediction ${created.id})`);
      return;
    }

    if (a.provider_phase === 'polling' || a.provider_phase === 'downloading') {
      if (a.next_poll_at && Date.parse(a.next_poll_at) > now()) return;
      const since = Date.parse(detail.recovered_at ?? a.provider_submitted_at);
      if (a.provider_phase === 'polling' && now() - since > config.prunaTimeoutMin * 60_000) {
        failAttempt(a, 'provider_timeout', `Pruna did not finish within ${config.prunaTimeoutMin} minutes.`, now());
        return;
      }
      let st;
      try {
        st = await pruna.getStatus(a.provider_job_ref);
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        a = stillMine(a.id);
        if (!a) return;
        if (e.code === 'provider_auth_failed' || !e.retryable) { failAttempt(a, e.code, e.message, now(), e.detail); return; }
        setPhase(a, { next_poll_at: iso(now() + config.prunaPollMs) }, now());
        return;
      }
      a = stillMine(a.id);
      if (!a) return;
      if (!st.done) {
        if (st.status !== a.provider_status) events.record(ctx, { type: 'provider.status', generationId: gen.id, detail: { attempt: a.number, status: st.status } });
        setPhase(a, { provider_status: st.status, next_poll_at: iso(now() + config.prunaPollMs) }, now());
        return;
      }
      if (st.failure) {
        setPhase(a, { provider_status: st.status }, now());
        failAttempt(a, st.failure.code, st.failure.message, now(), { ...JSON.parse(a.provider_detail_json || '{}'), ...st.failure.detail });
        return;
      }
      // succeeded → download right away (Pruna deletes outputs within 1 h; PRD v0.3 E5)
      const succeededAt = detail.succeeded_at ?? iso(now());
      if (a.provider_phase !== 'downloading') {
        setPhase(a, { provider_phase: 'downloading', provider_status: 'succeeded', provider_detail_json: JSON.stringify({ ...detail, succeeded_at: succeededAt }) }, now());
      }
      let bytes;
      try {
        bytes = await pruna.download(st.generationUrl);
      } catch (e) {
        if (!(e instanceof ProviderError)) throw e;
        a = stillMine(a.id);
        if (!a) return;
        if (now() - Date.parse(succeededAt) > config.prunaDownloadWindowMs) {
          failAttempt(a, 'provider_output_lost', 'Pruna finished, but the result could not be downloaded before it expired.', now());
        } else {
          setPhase(a, { next_poll_at: iso(now() + 5000), provider_detail_json: JSON.stringify({ ...detail, succeeded_at: succeededAt }) }, now());
        }
        return;
      }
      a = stillMine(a.id);
      if (!a) return;
      const est = JSON.parse(gen.estimate_json);
      const d = JSON.parse(a.provider_detail_json || '{}');
      const notice = `AI-generated with Pruna ${engine.model}.`;
      const manifest = {
        is_mock: false,
        ai_generated: true,
        notice,
        generation_id: gen.id,
        attempt_number: a.number,
        request_hash: gen.request_hash,
        inputs: inputsFor(ctx, gen.id).map((i) => ({ asset_id: i.asset_id, role: i.role, figure: i.figure || null, sha256: i.sha256 })),
        provider: 'pruna',
        provider_model: engine.model,
        resolution: est.resolution,
        prediction_id: a.provider_job_ref,
        instruction_prompt: d.instruction_prompt ?? null,
        estimated_cost_usd: est.total,
        timings: { submitted_at: a.provider_submitted_at, succeeded_at: d.succeeded_at ?? succeededAt, downloaded_at: iso(now()) },
      };
      storeOutputs(a, gen, { video: bytes, poster: null, manifest: Buffer.from(JSON.stringify(manifest, null, 2) + '\n') },
        { video: `Pruna ${engine.model} output`, manifest: 'Output manifest' }, 'provider_output', { is_mock: false, ai_generated: true, notice, provider_model: engine.model }, now(),
        { prediction_id: a.provider_job_ref, engine: engine.id });
    }
  }

  function advance(now) {
    for (const a of mine.all(workerId)) {
      if (a.provider === 'mock') { mockStep(a, now); continue; }
      // live: keep the lease alive while a step is in flight
      db.prepare(`UPDATE attempts SET lease_expires_at = ? WHERE id = ? AND lease_owner = ? AND state = 'running'`).run(iso(now + config.leaseMs), a.id, workerId);
      if (inflight.has(a.id)) continue;
      if (a.next_poll_at && Date.parse(a.next_poll_at) > now) continue;
      const p = liveStep(a)
        .catch((err) => log(`live step error ${a.id}: ${err.code || err.message}`))
        .finally(() => inflight.delete(a.id));
      inflight.set(a.id, p);
    }
  }

  function tick() {
    if (ticking) return;
    ticking = true;
    try {
      const now = clock.now();
      claim(now);
      advance(now);
    } catch (err) {
      log(`worker tick error: ${err.code || err.message}`);
    } finally {
      ticking = false;
    }
  }

  return {
    id: workerId,
    tick,
    /** Resolves when all in-flight live steps settle (tests, shutdown). */
    async drain() {
      while (inflight.size) await Promise.allSettled([...inflight.values()]);
    },
    start() {
      if (!timer) timer = setInterval(tick, config.workerTickMs);
      timer.unref?.();
      tick();
    },
    async stop() {
      if (timer) clearInterval(timer);
      timer = null;
      await Promise.allSettled([...inflight.values()]);
    },
  };
}
