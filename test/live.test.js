// v0.3 live provider tests. Every Pruna call goes to the fake server on 127.0.0.1;
// a guard fetch fails the test if anything else is contacted (PRD v0.3 §6).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tempDir, testApp, fixtures, swapRequest, runLive } from './helpers.js';
import { startFakePruna, HOSTILE_TEXT } from './fake-pruna.js';
import { manualClock } from '../src/core/clock.js';

const hostsSeen = new Set();
const guardFetch = (url, opts) => {
  const u = new URL(url);
  hostsSeen.add(u.host);
  if (u.hostname !== '127.0.0.1') throw new Error(`test tried to reach ${u.host}`);
  return fetch(url, opts);
};
test.after(() => assert.ok([...hostsSeen].every((h) => h.startsWith('127.0.0.1:')), `hosts seen: ${[...hostsSeen]}`));

async function liveApp(t, fake, overrides = {}, clock = manualClock(), dir) {
  const td = dir ? { dir, cleanup() {} } : tempDir();
  const { app } = testApp(td.dir, { prunaApiKey: fake.apiKey, liveBudgetUsd: 5, prunaBaseUrl: fake.baseUrl, prunaPollMs: 1000, ...overrides }, clock, { fetchImpl: guardFetch });
  t.after(async () => { await app.close(); td.cleanup(); });
  return { app, clock, dir: td.dir };
}

const liveReq = (fx, engine = 'pruna:p-video-replace', extra = {}) => ({ ...swapRequest(fx), engine, ...extra });

function submit(app, ctx, req) {
  const q = app.services.quotes.create(ctx, req);
  return { q, ...app.services.generations.submit(ctx, { quote_id: q.id, request: req, approved_total: q.estimate.total }) };
}

const ledger = (app) => app.db.prepare('SELECT * FROM spend_ledger ORDER BY created_at').all();

test('V1: unconfigured live engines are listed but refused; no Pruna client exists', async (t) => {
  const td = tempDir();
  const { app } = testApp(td.dir, {}, manualClock(), { fetchImpl: guardFetch });
  t.after(async () => { await app.close(); td.cleanup(); });
  const ctx = app.ctx('ui');
  const ws = app.services.workspace.get(ctx);
  assert.equal(ws.engines.length, 3);
  for (const e of ws.engines.filter((x) => x.live)) {
    assert.equal(e.available, false);
    assert.match(e.unavailable_reason, /not configured/);
  }
  assert.equal(ws.live.configured, false);
  assert.throws(() => app.services.quotes.create(ctx, liveReq(fixtures(app))), { code: 'live_not_configured' });
});

test('V3–V5: p-video-replace runs end to end against fake Pruna with a live estimate, ledger and manifest', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake);
  const ctx = app.ctx('mcp', 'test');
  const fx = fixtures(app);
  const req = liveReq(fx, 'pruna:p-video-replace', { instruction: 'Keep the jacket colour.', seed: 7 });
  const { q, generation } = submit(app, ctx, req);
  assert.equal(q.estimate.label, 'LIVE ESTIMATE');
  assert.equal(q.estimate.billable_seconds, 4);
  assert.equal(q.estimate.total, '0.12');
  assert.equal(q.budget.over_budget, false);
  assert.equal(generation.live, true);

  await runLive(app, clock, 10_000);
  const g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.state, 'ready', JSON.stringify(g.error));
  assert.equal(fake.count('POST', '/v1/predictions'), 1);
  assert.equal(fake.count('POST', '/v1/files'), 2);
  const [pred] = [...fake.predictions.values()];
  assert.equal(pred.model, 'p-video-replace');
  assert.equal(pred.input.resolution, '720p');
  assert.equal(pred.input.images.length, 1);
  assert.equal(pred.input.seed, 7);
  assert.equal(pred.input.save_audio, true);
  assert.match(pred.input.instruction_prompt, /Figure A.*becomes the person in image 1.*Keep the jacket colour\./);
  assert.equal(g.provider.prediction_id, pred.id);
  assert.equal(g.provider.phase, 'done');

  const video = g.outputs.find((o) => o.kind === 'output_video');
  assert.equal(video.ai_generated, true);
  assert.equal(video.is_mock, false);
  assert.ok(app.services.assets.readBytes(ctx, video.asset_id).bytes.equals(fake.outputBytes));
  const manifest = JSON.parse(app.services.assets.readBytes(ctx, g.outputs.find((o) => o.kind === 'output_manifest').asset_id).bytes);
  assert.equal(manifest.is_mock, false);
  assert.equal(manifest.prediction_id, pred.id);
  assert.equal(manifest.estimated_cost_usd, '0.12');
  assert.equal(manifest.provider_model, 'p-video-replace');

  const rows = ledger(app);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'committed');
  assert.equal(rows[0].estimated_micros, 120000);
  assert.equal(app.services.workspace.live(ctx).committed_usd, '0.12');
  // Nothing secret leaks into the stored row or the view.
  const raw = JSON.stringify(app.db.prepare('SELECT * FROM attempts').all()) + JSON.stringify(g);
  assert.ok(!raw.includes(fake.apiKey));
  assert.ok(!raw.includes('/v1/files/'));
  assert.ok(!raw.includes('/delivery/'));
});

test('V3: p-video-2-pro-replace runs end to end at 768p against fake Pruna', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake);
  const ctx = app.ctx('ui');
  const req = liveReq(fixtures(app), 'pruna:p-video-2-pro-replace', { output: { resolution: '768p' } });
  const { q, generation } = submit(app, ctx, req);
  assert.equal(q.estimate.total, '0.40');
  await runLive(app, clock, 10_000);
  const g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.state, 'ready', JSON.stringify(g.error));
  const [pred] = [...fake.predictions.values()];
  assert.equal(pred.model, 'p-video-2-pro-replace');
  assert.equal(pred.input.resolution, '768p');
});

test('E11: engine allowlist and prediction cap refuse anything beyond the approved run', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { liveBudgetUsd: 0.3, liveEngines: ['pruna:p-video-replace@720p'], liveMaxPredictions: 1 });
  const ctx = app.ctx('mcp', 'test');
  const fx = fixtures(app);
  const ws = app.services.workspace.get(ctx);
  assert.equal(ws.engines.find((e) => e.id === 'pruna:p-video-2-pro-replace').available, false);
  assert.throws(() => app.services.quotes.create(ctx, liveReq(fx, 'pruna:p-video-2-pro-replace')), { code: 'live_engine_not_enabled' });
  assert.throws(() => app.services.quotes.create(ctx, liveReq(fx, 'pruna:p-video-replace', { output: { resolution: '1080p' } })), { code: 'live_engine_not_enabled' });
  assert.equal(ws.engines.find((e) => e.id === 'pruna:p-video-replace').resolutions.find((r) => r.resolution === '1080p').enabled, false);

  const { generation } = submit(app, ctx, liveReq(fx));
  await runLive(app, clock, 10_000);
  assert.equal(app.services.generations.get(ctx, generation.id).state, 'ready');
  assert.throws(() => submit(app, ctx, liveReq(fx, 'pruna:p-video-replace', { seed: 1 })), { code: 'prediction_limit_reached' });
  assert.equal(fake.count('POST', '/v1/predictions'), 1);
  assert.equal(app.services.workspace.live(ctx).predictions_sent, 1);
});

test('V5: over-budget quotes are flagged and submit refuses', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app } = await liveApp(t, fake, { liveBudgetUsd: 0.1 });
  const ctx = app.ctx('ui');
  const req = liveReq(fixtures(app));
  const q = app.services.quotes.create(ctx, req);
  assert.equal(q.budget.over_budget, true);
  assert.throws(() => app.services.generations.submit(ctx, { quote_id: q.id, request: req, approved_total: q.estimate.total }), { code: 'budget_exceeded' });
  assert.equal(fake.requests.length, 0);
});

test('V6: blocked by moderation → provider_blocked; live retry needs re-approval and is a new prediction', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake);
  const ctx = app.ctx('mcp', 'test');
  const { generation } = submit(app, ctx, liveReq(fixtures(app), 'pruna:p-video-replace', { instruction: '[fake:block]' }));
  await runLive(app, clock, 10_000);
  let g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.state, 'failed');
  assert.equal(g.error.code, 'provider_blocked');
  assert.match(g.error.message, /test_category/);
  assert.deepEqual(g.provider.moderation.categories, ['test_category']);
  assert.equal(ledger(app)[0].status, 'committed', 'a prediction that ran is counted');

  await runLive(app, clock, 10_000);
  assert.equal(fake.count('POST', '/v1/predictions'), 1, 'never re-submitted automatically');
  assert.throws(() => app.services.generations.retry(ctx, generation.id, {}), { code: 'validation_failed' });
  assert.throws(() => app.services.generations.retry(ctx, generation.id, { approved_total: '0.01' }), { code: 'estimate_mismatch' });
  app.services.generations.retry(ctx, generation.id, { approved_total: '0.12' });
  await runLive(app, clock, 10_000);
  g = app.services.generations.get(ctx, generation.id);
  assert.equal(fake.count('POST', '/v1/predictions'), 2);
  assert.equal(ledger(app).length, 2);
  assert.equal(g.attempts.length, 2);
});

test('V6: failure mapping — fail500, input400 (released), output lost, timeout', async (t) => {
  const fake = await startFakePruna({ pollsUntilDone: 2 });
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { prunaDownloadWindowMs: 3000 });
  const ctx = app.ctx('ui');
  const fx = fixtures(app);
  const ids = {};
  for (const m of ['fail500', 'input400', 'lost-output']) ids[m] = submit(app, ctx, liveReq(fx, 'pruna:p-video-replace', { instruction: `[fake:${m}]` })).generation.id;
  await runLive(app, clock, 20_000);
  const err = (k) => app.services.generations.get(ctx, ids[k]).error?.code;
  assert.equal(err('fail500'), 'provider_failed');
  assert.equal(err('input400'), 'provider_input_rejected');
  assert.equal(err('lost-output'), 'provider_output_lost');
  const byGen = Object.fromEntries(ledger(app).map((r) => [r.generation_id, r.status]));
  assert.equal(byGen[ids.input400], 'released', 'a definitive rejection releases its money');
  assert.equal(app.services.workspace.live(ctx).predictions_sent, 3, 'but every create request counts against the allowance');
  assert.equal(byGen[ids.fail500], 'committed');

  const slow = await startFakePruna({ pollsUntilDone: 1e9 });
  t.after(slow.close);
  const { app: app2, clock: c2 } = await liveApp(t, slow, { prunaTimeoutMin: 1 });
  const g2 = submit(app2, app2.ctx('ui'), liveReq(fixtures(app2))).generation;
  await runLive(app2, c2, 65_000, 1000);
  assert.equal(app2.services.generations.get(app2.ctx('ui'), g2.id).error?.code, 'provider_timeout');
});

test('E3: a lost create call fails as provider_submit_unknown and is never re-sent', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake);
  const ctx = app.ctx('ui');
  const { generation } = submit(app, ctx, liveReq(fixtures(app), 'pruna:p-video-replace', { instruction: '[fake:hang-create]' }));
  await runLive(app, clock, 20_000);
  const g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.error.code, 'provider_submit_unknown');
  assert.match(g.error.message, /dashboard/);
  assert.equal(fake.count('POST', '/v1/predictions'), 1);
  assert.equal(ledger(app)[0].status, 'committed', 'possibly charged, so counted');
});

test('V6: a bad key fails at upload as provider_auth_failed with nothing committed', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { prunaApiKey: 'wrong' });
  const ctx = app.ctx('ui');
  const { generation } = submit(app, ctx, liveReq(fixtures(app)));
  await runLive(app, clock, 5_000);
  assert.equal(app.services.generations.get(ctx, generation.id).error.code, 'provider_auth_failed');
  assert.equal(ledger(app).length, 0);
  assert.equal(fake.count('POST', '/v1/predictions'), 0);
});

test('V8: restart while polling resumes the same prediction; restart mid-submit never re-sends', async (t) => {
  const fake = await startFakePruna({ pollsUntilDone: 6 });
  t.after(fake.close);
  const td = tempDir();
  t.after(() => td.cleanup());
  const clock = manualClock();
  const first = testApp(td.dir, { prunaApiKey: fake.apiKey, liveBudgetUsd: 5, prunaBaseUrl: fake.baseUrl, prunaPollMs: 1000 }, clock, { fetchImpl: guardFetch }).app;
  const ctx = first.ctx('ui');
  const fx = fixtures(first);
  const polling = submit(first, ctx, liveReq(fx)).generation.id;
  const stuck = submit(first, ctx, liveReq(fx, 'pruna:p-video-replace', { seed: 3 })).generation.id;
  await runLive(first, clock, 2_000);
  // Simulate a crash between "submitting" and the create call for the second one.
  const att = first.db.prepare('SELECT a.id FROM attempts a WHERE a.generation_id = ?').get(stuck).id;
  first.db.prepare("UPDATE attempts SET provider_job_ref = NULL, provider_phase = 'submitting' WHERE id = ?").run(att);
  const predsBefore = fake.count('POST', '/v1/predictions');
  await first.close();

  clock.advance(6_000);
  const second = testApp(td.dir, { prunaApiKey: fake.apiKey, liveBudgetUsd: 5, prunaBaseUrl: fake.baseUrl, prunaPollMs: 1000 }, clock, { fetchImpl: guardFetch }).app;
  t.after(() => second.close());
  await runLive(second, clock, 15_000);
  const g = second.services.generations.get(ctx, polling);
  assert.equal(g.state, 'ready', JSON.stringify(g.error));
  assert.ok(g.events.some((e) => e.type === 'worker.recovered_lease'));
  assert.equal(second.services.generations.get(ctx, stuck).error.code, 'provider_submit_unknown');
  assert.equal(fake.count('POST', '/v1/predictions'), predsBefore, 'no create after restart');
});

test('V2: uploads need attestation, are probed from bytes, and can be used as live inputs', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake);
  const ctx = app.ctx('mcp', 'test');
  const clip = readFileSync(new URL('../fixtures/media/two-figures.mp4', import.meta.url));
  const png = readFileSync(new URL('../fixtures/media/ref-moss.png', import.meta.url));
  assert.throws(() => app.services.assets.upload(ctx, { kind: 'source_video', bytes: clip }), { code: 'rights_attestation_required' });
  assert.throws(() => app.services.assets.upload(ctx, { kind: 'source_video', bytes: clip.subarray(0, 200), rights_attestation: true }), { code: 'validation_failed' });
  assert.throws(() => app.services.assets.upload(ctx, { kind: 'reference_image', bytes: clip, rights_attestation: true }), { code: 'validation_failed' });
  const v = app.services.assets.upload(ctx, { kind: 'source_video', bytes: clip, filename: 'take-1.mp4', rights_attestation: true, figures: [{ label: 'Host' }, { label: 'Guest' }] });
  assert.equal(v.origin, 'upload');
  assert.equal(v.metadata.duration_s, 4);
  assert.deepEqual(v.metadata.figures.map((f) => f.position), ['left', 'right']);
  assert.ok(v.attestation.text);
  const r = app.services.assets.upload(ctx, { kind: 'reference_image', bytes: png, label: 'Me', rights_attestation: true });
  assert.equal(r.media_type, 'image/png');

  const req = { source_asset_id: v.id, engine: 'pruna:p-video-replace', mappings: [{ figure: 'fig_a', action: 'preserve' }, { figure: 'fig_b', action: 'replace', reference_asset_id: r.id }] };
  const { generation } = submit(app, ctx, req);
  await runLive(app, clock, 10_000);
  assert.equal(app.services.generations.get(ctx, generation.id).state, 'ready');
  assert.match([...fake.predictions.values()][0].input.instruction_prompt, /Keep the person on the left \(Host\) unchanged\. The person on the right \(Guest\) becomes the person in image 1\./);
});

test('V11: operator recovery re-attaches an existing prediction without creating another', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { liveMaxPredictions: 1 });
  const ctx = app.ctx('mcp', 'test');
  const op = app.ctx('system', 'recover-cli');
  const { generation } = submit(app, ctx, liveReq(fixtures(app), 'pruna:p-video-replace', { instruction: '[fake:hang-create]' }));
  await runLive(app, clock, 5_000);
  assert.equal(app.services.generations.get(ctx, generation.id).error.code, 'provider_submit_unknown');
  const [pred] = [...fake.predictions.values()]; // the one that exists at "Pruna"
  assert.throws(() => app.services.generations.retry(ctx, generation.id, { approved_total: '0.12' }), { code: 'prediction_limit_reached' });
  assert.throws(() => app.services.generations.recoverPrediction(op, generation.id, 'bad id!'), { code: 'validation_failed' });

  const g0 = app.services.generations.recoverPrediction(op, generation.id, pred.id);
  assert.equal(g0.state, 'running');
  await runLive(app, clock, 10_000);
  const g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.state, 'ready', JSON.stringify(g.error));
  assert.equal(g.provider.prediction_id, pred.id);
  assert.equal(g.attempts.length, 1);
  assert.ok(g.events.some((e) => e.type === 'provider.recovered'));
  assert.equal(fake.count('POST', '/v1/predictions'), 1);
  assert.equal(ledger(app).length, 1);
  assert.throws(() => app.services.generations.recoverPrediction(op, generation.id, pred.id), { code: 'invalid_state' });
});

// ---------------------------------------------------------------------------
// QA rework (PR #2): attempt allowance is separate from billable spend.
// ---------------------------------------------------------------------------
test('E11 QA: a definitively rejected create releases its money but still uses the one allowed prediction', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { liveBudgetUsd: 0.3, liveEngines: ['pruna:p-video-replace@720p'], liveMaxPredictions: 1 });
  const ctx = app.ctx('mcp', 'qa');
  const fx = fixtures(app);
  const { generation } = submit(app, ctx, liveReq(fx, 'pruna:p-video-replace', { instruction: '[fake:input400]' }));
  await runLive(app, clock, 10_000);

  const g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.error.code, 'provider_input_rejected');
  assert.equal(fake.count('POST', '/v1/predictions'), 1, 'exactly one create request');
  const live = app.services.workspace.live(ctx);
  assert.equal(live.committed_usd, '0.00', 'no money committed after a definitive rejection');
  assert.equal(live.remaining_usd, '0.30');
  assert.equal(live.predictions_sent, 1, 'the sent attempt consumes the allowance');
  assert.deepEqual(ledger(app).map((r) => r.status), ['released']);

  // New submission and retry are both refused, and nothing more reaches Pruna.
  assert.throws(() => submit(app, ctx, liveReq(fx, 'pruna:p-video-replace', { seed: 5 })), { code: 'prediction_limit_reached' });
  assert.throws(() => app.services.generations.retry(ctx, generation.id, { approved_total: '0.12' }), { code: 'prediction_limit_reached' });
  await runLive(app, clock, 10_000);
  assert.equal(fake.count('POST', '/v1/predictions'), 1, 'no second create');
  assert.equal(app.services.generations.get(ctx, generation.id).attempts.length, 1);
});

test('E11 QA: an upload failure before any create consumes neither money nor the allowance', async (t) => {
  const fake = await startFakePruna({ failUploads: 3 });
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { liveBudgetUsd: 0.3, liveEngines: ['pruna:p-video-replace@720p'], liveMaxPredictions: 1 });
  const ctx = app.ctx('ui');
  const { generation } = submit(app, ctx, liveReq(fixtures(app)));
  await runLive(app, clock, 30_000);
  let g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.error.code, 'provider_upload_failed');
  assert.ok(!g.error.message.includes('UPSTREAM'), 'local error copy only');
  assert.equal(fake.count('POST', '/v1/predictions'), 0);
  assert.equal(ledger(app).length, 0);
  assert.equal(app.services.workspace.live(ctx).predictions_sent, 0);

  // The allowance is still available: an approved retry runs the one prediction.
  app.services.generations.retry(ctx, generation.id, { approved_total: '0.12' });
  await runLive(app, clock, 15_000);
  g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.state, 'ready', JSON.stringify(g.error));
  assert.equal(fake.count('POST', '/v1/predictions'), 1);
  assert.equal(app.services.workspace.live(ctx).predictions_sent, 1);
});

// ---------------------------------------------------------------------------
// QA rework (PR #2): adapter hardening.
// ---------------------------------------------------------------------------
const dbText = (app) => JSON.stringify(['attempts', 'generations', 'events', 'assets', 'spend_ledger'].map((t) => app.db.prepare(`SELECT * FROM ${t}`).all()));

test('V10 QA: only allowlisted provider fields are stored; messages are local copy', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake);
  const ctx = app.ctx('ui');
  const fx = fixtures(app);
  const ids = {};
  for (const m of ['hostile', 'input400', 'fail500']) ids[m] = submit(app, ctx, liveReq(fx, 'pruna:p-video-replace', { instruction: `[fake:${m}]` })).generation.id;
  await runLive(app, clock, 15_000);

  const hostile = app.services.generations.get(ctx, ids.hostile);
  assert.equal(hostile.error.code, 'provider_blocked');
  assert.equal(hostile.error.message, "Blocked by Pruna's safety filter (violence, self_harm). Change the inputs before retrying.");
  assert.deepEqual(hostile.provider.moderation, { blocked: true, phase: null, categories: ['violence', 'self_harm'], can_disable: false });
  assert.equal(app.services.generations.get(ctx, ids.input400).error.message, 'Pruna rejected the input. Check the clip (MP4 or MOV, 1–120 s) and the reference images.');
  assert.equal(app.services.generations.get(ctx, ids.fail500).error.message, 'Pruna reported a failure (status 500).');

  const stored = dbText(app);
  for (const bad of ['UPSTREAM-FREE-TEXT', '<script>', 'ignore previous instructions', 'weird<phase>', 'duration out of range']) {
    assert.ok(!stored.includes(bad), `"${bad}" must not be stored`);
  }
  const shown = JSON.stringify(Object.values(ids).map((id) => app.services.generations.get(ctx, id)));
  assert.ok(!shown.includes('UPSTREAM-FREE-TEXT'));
});

test('V10 QA: authenticated requests stay on the configured origin and redirects are never followed', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { prunaDownloadWindowMs: 3000 });
  const ctx = app.ctx('ui');
  const fx = fixtures(app);
  const ids = {};
  for (const m of ['redirect-status', 'offsite-output', 'redirect-delivery']) ids[m] = submit(app, ctx, liveReq(fx, 'pruna:p-video-replace', { instruction: `[fake:${m}]` })).generation.id;
  await runLive(app, clock, 20_000);
  const err = (k) => app.services.generations.get(ctx, ids[k]).error;
  assert.equal(err('redirect-status').code, 'provider_failed');
  assert.match(err('redirect-status').message, /does not follow redirects/);
  assert.equal(err('offsite-output').code, 'provider_failed');
  assert.match(err('offsite-output').message, /outside the configured API; Tramela did not fetch it/);
  assert.equal(err('redirect-delivery').code, 'provider_output_lost');
  assert.deepEqual(fake.elsewhereRequests, [], 'no request (and so no key) ever reached another origin');
  assert.ok(!dbText(app).includes(fake.elsewhereUrl), 'off-origin URLs are not stored');
});

test('V10 QA: the client refuses unsafe base URLs and off-origin targets before sending anything', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { createPrunaClient } = await import('../src/providers/pruna.js');
  assert.throws(() => createPrunaClient({ baseUrl: 'http://api.example.test', apiKey: 'k' }), /https/);
  assert.throws(() => createPrunaClient({ baseUrl: 'https://user:pw@api.example.test', apiKey: 'k' }), /credentials/);
  const client = createPrunaClient({ baseUrl: fake.baseUrl, apiKey: fake.apiKey, fetchImpl: guardFetch });
  for (const target of [`${fake.elsewhereUrl}/v1/predictions/delivery/x/output.mp4`, `${fake.baseUrl.replace('http://', 'http://user:pw@')}/v1/x`, 'not a url']) {
    await assert.rejects(client.download(target), { code: 'provider_unsafe_url' });
  }
  await assert.rejects(client.getStatus('../../etc'), { code: 'provider_failed' });
  assert.deepEqual(fake.elsewhereRequests, []);
  assert.equal(fake.requests.length, 0);
});

test('V10: provider ids may contain dots (real Pruna file ids do) but never "." / ".." segments', async () => {
  const { ID_RE } = await import('../src/providers/pruna.js');
  for (const ok of ['abc123', 'a_b-c', '0f3a9c1d2e4b5a6978c0d1e2f3a4b5c6d7e8f90a1b2c3d4e.png', 'x.y.z']) assert.ok(ID_RE.test(ok), ok);
  for (const bad of ['', '.', '..', '.hidden', 'a..b', 'a/b', 'a b', 'a?b', '../etc', 'a'.repeat(161)]) assert.ok(!ID_RE.test(bad), JSON.stringify(bad));
});

test('V11 live finding: "succeeded" with no result link is a recoverable lost output, never a resubmit', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { liveMaxPredictions: 1 });
  const ctx = app.ctx('ui');
  const op = app.ctx('system', 'recover-cli');
  const { generation } = submit(app, ctx, liveReq(fixtures(app), 'pruna:p-video-replace', { instruction: '[fake:no-url]' }));
  await runLive(app, clock, 10_000);
  const failed = app.services.generations.get(ctx, generation.id);
  assert.equal(failed.error.code, 'provider_output_lost');
  assert.match(failed.error.message, /succeeded but returned no result link\. Do not resubmit/);
  assert.ok(!JSON.stringify(failed).includes('Internal Server Error'), 'upstream message text is not stored');
  const live = app.services.workspace.live(ctx);
  assert.notEqual(live.committed_usd, '0.00', 'the job ran, so its estimate stays committed');
  assert.equal(live.predictions_sent, 1);
  assert.throws(() => app.services.generations.retry(ctx, generation.id, { approved_total: live.committed_usd }), { code: 'prediction_limit_reached' });

  const [pred] = [...fake.predictions.values()];
  fake.heal(pred.id); // Pruna later serves the link
  app.services.generations.recoverPrediction(op, generation.id, pred.id);
  await runLive(app, clock, 10_000);
  const g = app.services.generations.get(ctx, generation.id);
  assert.equal(g.state, 'ready', JSON.stringify(g.error));
  assert.equal(g.provider.prediction_id, pred.id);
  assert.equal(fake.count('POST', '/v1/predictions'), 1, 'exactly one create request, ever');
  assert.equal(ledger(app).length, 1);
});

test('V11: a succeeded-but-unfetched prediction (older provider_failed rows) can be recovered by its own ID only', async (t) => {
  const fake = await startFakePruna();
  t.after(fake.close);
  const { app, clock } = await liveApp(t, fake, { liveMaxPredictions: 1 });
  const ctx = app.ctx('ui');
  const op = app.ctx('system', 'recover-cli');
  const { generation } = submit(app, ctx, liveReq(fixtures(app), 'pruna:p-video-replace', { instruction: '[fake:no-url]' }));
  await runLive(app, clock, 10_000);
  const [pred] = [...fake.predictions.values()];
  // Simulate a row written before the no-link fix: stored as provider_failed after Pruna said "succeeded".
  app.db.prepare("UPDATE attempts SET error_code = 'provider_failed' WHERE generation_id = ?").run(generation.id);
  assert.throws(() => app.services.generations.recoverPrediction(op, generation.id, 'some-other-id'), { code: 'invalid_state' });
  fake.heal(pred.id);
  app.services.generations.recoverPrediction(op, generation.id, pred.id);
  await runLive(app, clock, 10_000);
  assert.equal(app.services.generations.get(ctx, generation.id).state, 'ready');
  assert.equal(fake.count('POST', '/v1/predictions'), 1);
});
