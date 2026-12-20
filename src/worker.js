import { randomBytes } from 'node:crypto';
import { iso } from './core/clock.js';
import { newId, sha256Hex } from './core/ids.js';
import { tx } from './store/db.js';
import { makeCtx } from './services/context.js';
import { MOCK_NOTICE } from './providers/mock.js';

/**
 * Lease-based worker (DATA-MODEL §8). Safe to run in more than one process
 * against the same data directory: every transition is a guarded UPDATE.
 */
export function createWorker({ db, objects, clock, config, provider, assets, events, label = 'worker', log = () => {} }) {
  const workerId = `${label}-${randomBytes(3).toString('hex')}`;
  let timer = null;
  let ticking = false;

  const claimable = db.prepare(`SELECT a.*, g.workspace_id FROM attempts a JOIN generations g ON g.id = a.generation_id
    WHERE (a.state = 'queued' AND a.not_before <= ?) OR (a.state = 'running' AND (a.lease_expires_at IS NULL OR a.lease_expires_at < ?))
    ORDER BY a.created_at LIMIT 10`);
  const mine = db.prepare(`SELECT a.*, g.workspace_id FROM attempts a JOIN generations g ON g.id = a.generation_id
    WHERE a.state = 'running' AND a.lease_owner = ?`);

  const ctxFor = (workspaceId) => makeCtx(workspaceId, 'worker', workerId);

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
          events.record(ctx, { type: 'attempt.started', generationId: a.generation_id, from: 'queued', to: 'running', detail: { attempt: a.number } });
        } else {
          const r = db.prepare(`UPDATE attempts SET lease_owner = ?, lease_expires_at = ? WHERE id = ? AND state = 'running' AND (lease_expires_at IS NULL OR lease_expires_at < ?)`)
            .run(workerId, lease, a.id, iso(now));
          if (r.changes !== 1) return;
          events.record(ctx, { type: 'worker.recovered_lease', generationId: a.generation_id, detail: { attempt: a.number, previous_owner: a.lease_owner } });
        }
      });
    }
  }

  function advance(now) {
    for (const a of mine.all(workerId)) {
      const ctx = ctxFor(a.workspace_id);
      const gen = db.prepare('SELECT * FROM generations WHERE id = ?').get(a.generation_id);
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
        tx(db, () => {
          const r = db.prepare(`UPDATE attempts SET state = 'failed', error_code = ?, error_message = ?, finished_at = ?, lease_owner = NULL, lease_expires_at = NULL
            WHERE id = ? AND lease_owner = ? AND state = 'running'`).run(step.code, step.message, iso(now), a.id, workerId);
          if (r.changes !== 1) return;
          db.prepare(`UPDATE generations SET state = 'failed', error_code = ?, error_message = ?, updated_at = ? WHERE id = ? AND state = 'running'`)
            .run(step.code, step.message, iso(now), gen.id);
          events.record(ctx, { type: 'attempt.failed', generationId: gen.id, from: 'running', to: 'failed', detail: { attempt: a.number, code: step.code } });
        });
        log(`generation ${gen.id} attempt ${a.number} failed: ${step.code}`);
      } else {
        finish(ctx, gen, a, now);
      }
    }
  }

  function finish(ctx, gen, a, now) {
    const inputs = db.prepare('SELECT * FROM generation_inputs WHERE generation_id = ? ORDER BY role DESC, figure').all(gen.id)
      .map((i) => ({ ...i, sha256: assets.get(ctx, i.asset_id)?.sha256 }));
    const out = provider.produce({ generation: gen, attempt: a, inputs });
    const base = `ws/${gen.workspace_id}/generations/${gen.id}/attempt-${a.number}`;
    // Bytes first (deterministic keys, so a crash here is harmless), then records.
    const video = objects.put(`${base}/output.mp4`, out.video);
    objects.put(`${base}/poster.png`, out.poster);
    const manifest = objects.put(`${base}/manifest.json`, out.manifest);
    tx(db, () => {
      const r = db.prepare(`UPDATE attempts SET state = 'succeeded', progress = 100, finished_at = ?, lease_owner = NULL, lease_expires_at = NULL
        WHERE id = ? AND lease_owner = ? AND state = 'running'`).run(iso(now), a.id, workerId);
      if (r.changes !== 1) return;
      const add = db.prepare(`INSERT INTO assets (id, workspace_id, kind, label, media_type, byte_size, sha256, storage_key, poster_key, origin, rights, metadata_json, generation_id, attempt_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'generation', 'mock_output_cc0', ?, ?, ?, ?)`);
      const meta = JSON.stringify({ is_mock: true, notice: MOCK_NOTICE });
      add.run(newId('ast'), gen.workspace_id, 'output_video', 'Mock output video', 'video/mp4', video.byte_size, video.sha256, `${base}/output.mp4`, `${base}/poster.png`, meta, gen.id, a.id, iso(now));
      add.run(newId('ast'), gen.workspace_id, 'output_manifest', 'Mock output manifest', 'application/json', manifest.byte_size, manifest.sha256, `${base}/manifest.json`, null, meta, gen.id, a.id, iso(now));
      db.prepare(`UPDATE generations SET state = 'ready', progress = 100, completed_at = ?, updated_at = ? WHERE id = ? AND state = 'running'`).run(iso(now), iso(now), gen.id);
      events.record(ctx, { type: 'attempt.succeeded', generationId: gen.id, from: 'running', to: 'ready', detail: { attempt: a.number, output_sha256: video.sha256 } });
    });
    log(`generation ${gen.id} ready (attempt ${a.number})`);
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
    start() {
      if (!timer) timer = setInterval(tick, config.workerTickMs);
      timer.unref?.();
      tick();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export { sha256Hex };
