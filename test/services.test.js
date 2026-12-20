import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { tempDir, testApp, fixtures, swapRequest, run } from './helpers.js';
import { manualClock } from '../src/core/clock.js';
import { makeCtx } from '../src/services/context.js';

const sha = (b) => createHash('sha256').update(b).digest('hex');

function setup(overrides) {
  const t = tempDir();
  const { app, clock } = testApp(t.dir, overrides);
  const fx = fixtures(app);
  return { ...t, app, clock, fx, ui: app.ctx('ui'), mcp: app.ctx('mcp', 'test-client'), done: () => { app.close(); t.cleanup(); } };
}

test('seed is idempotent and fixtures are verified', () => {
  const s = setup();
  try {
    s.app.services.assets.seed('ws_local', 'Local workspace');
    const all = s.app.services.assets.list(s.ui);
    assert.equal(all.length, 4);
    assert.equal(all[0].fixture_key, 'two-figures');
    for (const a of all) assert.equal(sha(s.app.services.assets.readBytes(s.ui, a.id).bytes), a.sha256);
    assert.ok(!('storage_key' in all[0]), 'storage keys are never exposed');
  } finally { s.done(); }
});

test('O1: quote returns a labelled mock estimate and creates no generation', () => {
  const s = setup();
  try {
    const q = s.app.services.quotes.create(s.ui, swapRequest(s.fx));
    assert.equal(q.status, 'open');
    assert.equal(q.estimate.is_mock, true);
    assert.equal(q.estimate.label, 'MOCK ESTIMATE');
    assert.equal(q.estimate.total, '0.20');
    assert.equal(q.estimate.billable_seconds, 4);
    assert.equal(q.expires_in_seconds, 900);
    assert.equal(s.app.services.generations.list(s.ui).length, 0);
  } finally { s.done(); }
});

test('validation rejects invalid mappings with field details', () => {
  const s = setup();
  try {
    const q = (req) => { try { s.app.services.quotes.create(s.ui, req); return null; } catch (e) { return e; } };
    const base = swapRequest(s.fx);
    let e = q({ ...base, mappings: [{ figure: 'fig_a', action: 'preserve' }, { figure: 'fig_b', action: 'preserve' }] });
    assert.equal(e.code, 'validation_failed'); assert.match(e.message, /at least one figure/);
    e = q({ ...base, mappings: [{ figure: 'fig_a', action: 'replace' }, { figure: 'fig_b', action: 'preserve' }] });
    assert.equal(e.details[0].field, 'mappings[0].reference_asset_id');
    e = q({ ...base, mappings: [{ figure: 'fig_z', action: 'replace', reference_asset_id: s.fx.ember.id }] });
    assert.match(e.message, /unknown figure/);
    e = q({ ...base, mappings: [base.mappings[0]] });
    assert.match(e.message, /fig_b" is not mapped/);
    e = q({ ...base, mappings: [base.mappings[0], { figure: 'fig_b', action: 'preserve', reference_asset_id: s.fx.moss.id }] });
    assert.match(e.message, /must be omitted/);
    e = q({ ...base, mappings: [{ ...base.mappings[0], reference_asset_id: s.fx.drill.id }, base.mappings[1]] });
    assert.match(e.message, /reference_image/);
    e = q({ ...base, output: { resolution: '4k' } });
    assert.match(e.message, /720p/);
    e = q({ ...base, extra: 1 });
    assert.match(e.message, /unknown field/);
  } finally { s.done(); }
});

test('O2/O3/O11: explicit submit runs queued → running → ready with deterministic outputs and recorded origin', () => {
  const s = setup();
  try {
    const req = swapRequest(s.fx);
    const q = s.app.services.quotes.create(s.ui, req);
    const { generation: g, deduplicated } = s.app.services.generations.submit(s.ui, { quote_id: q.id, request: req, approved_total: '0.20', idempotency_key: 'k-1' });
    assert.equal(deduplicated, false);
    assert.equal(g.state, 'queued');
    assert.equal(g.origin, 'ui');
    assert.equal(s.app.services.quotes.get(s.ui, q.id).status, 'consumed');

    run(s.app, s.clock, 750);
    assert.equal(s.app.services.generations.get(s.ui, g.id).state, 'queued', 'respects mock queue delay');
    run(s.app, s.clock, 500);
    let cur = s.app.services.generations.get(s.ui, g.id);
    assert.equal(cur.state, 'running');
    run(s.app, s.clock, 2000);
    cur = s.app.services.generations.get(s.ui, g.id);
    assert.equal(cur.state, 'running');
    assert.ok(cur.progress >= 40 && cur.progress < 100, `progress ${cur.progress}`);
    run(s.app, s.clock, 2500);
    cur = s.app.services.generations.get(s.ui, g.id);
    assert.equal(cur.state, 'ready');
    assert.equal(cur.progress, 100);
    assert.deepEqual(cur.outputs.map((o) => o.kind), ['output_video', 'output_manifest']);
    const video = cur.outputs[0];
    assert.equal(sha(s.app.services.assets.readBytes(s.ui, video.asset_id).bytes), video.sha256);
    const manifest = JSON.parse(s.app.services.assets.readBytes(s.ui, cur.outputs[1].asset_id).bytes);
    assert.equal(manifest.is_mock, true);
    assert.equal(manifest.request_hash, cur.request_hash);
    assert.equal(manifest.inputs.length, 2);
    assert.deepEqual(cur.events.map((e) => `${e.type}/${e.surface}`), ['generation.submitted/ui', 'attempt.started/worker', 'attempt.succeeded/worker']);
    assert.equal(cur.estimate.total, '0.20');
  } finally { s.done(); }
});

test('O6: expired, mismatched and wrongly approved submissions are rejected and create nothing', () => {
  const s = setup({ quoteTtlSeconds: 60 });
  try {
    const req = swapRequest(s.fx);
    const q = s.app.services.quotes.create(s.ui, req);
    const sub = (args) => { try { s.app.services.generations.submit(s.ui, { quote_id: q.id, request: req, approved_total: '0.20', ...args }); return null; } catch (e) { return e.code; } };
    assert.equal(sub({ request: swapRequest(s.fx, s.fx.moss) }), 'quote_mismatch');
    assert.equal(sub({ request: { ...req, preserve: { audio: false } } }), 'quote_mismatch');
    assert.equal(sub({ approved_total: '0.19' }), 'estimate_mismatch');
    assert.equal(sub({ approved_total: 'free' }), 'validation_failed');
    assert.equal(sub({ quote_id: 'qt_nope' }), 'not_found');
    s.clock.advance(60_000);
    assert.equal(s.app.services.quotes.get(s.ui, q.id).status, 'expired');
    assert.equal(sub({}), 'quote_expired');
    assert.equal(s.app.services.generations.list(s.ui).length, 0);
  } finally { s.done(); }
});

test('O7: duplicate submissions are safe across surfaces and keys', () => {
  const s = setup();
  try {
    const req = swapRequest(s.fx);
    const q = s.app.services.quotes.create(s.ui, req);
    const a = s.app.services.generations.submit(s.ui, { quote_id: q.id, request: req, approved_total: '0.20', idempotency_key: 'same' });
    const b = s.app.services.generations.submit(s.ui, { quote_id: q.id, request: req, approved_total: '0.20', idempotency_key: 'same' });
    const c = s.app.services.generations.submit(s.mcp, { quote_id: q.id, request: req, approved_total: '0.2' });
    assert.equal(b.deduplicated, true);
    assert.equal(c.deduplicated, true);
    assert.equal(a.generation.id, b.generation.id);
    assert.equal(a.generation.id, c.generation.id);
    assert.equal(s.app.services.generations.list(s.ui).length, 1);
    assert.equal(s.app.services.generations.get(s.ui, a.generation.id).attempts.length, 1);

    const q2 = s.app.services.quotes.create(s.ui, req);
    assert.throws(() => s.app.services.generations.submit(s.ui, { quote_id: q2.id, request: req, approved_total: '0.20', idempotency_key: 'same' }), { code: 'idempotency_conflict' });
  } finally { s.done(); }
});

test('O8: failure drill fails attempt 1, retry recovers, duplicate retries are safe', () => {
  const s = setup();
  try {
    const req = { source_asset_id: s.fx.drill.id, mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: s.fx.moss.id }] };
    const q = s.app.services.quotes.create(s.mcp, req);
    const { generation: g } = s.app.services.generations.submit(s.mcp, { quote_id: q.id, request: req, approved_total: q.estimate.total });
    run(s.app, s.clock, 4000);
    let cur = s.app.services.generations.get(s.mcp, g.id);
    assert.equal(cur.state, 'failed');
    assert.equal(cur.error.code, 'mock_provider_unavailable');
    assert.equal(cur.attempts[0].state, 'failed');

    const r1 = s.app.services.generations.retry(s.ui, g.id);
    const r2 = s.app.services.generations.retry(s.mcp, g.id);
    assert.equal(r1.deduplicated, false);
    assert.equal(r2.deduplicated, true);
    assert.equal(r1.generation.attempts.length, 2);
    run(s.app, s.clock, 6000);
    cur = s.app.services.generations.get(s.ui, g.id);
    assert.equal(cur.state, 'ready');
    assert.equal(cur.attempt_count, 2);
    assert.equal(cur.error, null);
    assert.equal(cur.estimate.total, q.estimate.total, 'retry keeps the approved estimate');
    assert.ok(cur.events.some((e) => e.type === 'generation.retried' && e.surface === 'ui'));
    assert.throws(() => s.app.services.generations.retry(s.ui, g.id), { code: 'invalid_state' });
  } finally { s.done(); }
});

test('access boundary: records in another workspace behave as missing', () => {
  const s = setup();
  try {
    s.app.services.assets.seed('ws_other', 'Other');
    const other = makeCtx('ws_other', 'mcp', 'intruder');
    const req = swapRequest(s.fx);
    const q = s.app.services.quotes.create(s.ui, req);
    const { generation: g } = s.app.services.generations.submit(s.ui, { quote_id: q.id, request: req, approved_total: '0.20' });
    assert.throws(() => s.app.services.generations.get(other, g.id), { code: 'not_found' });
    assert.throws(() => s.app.services.quotes.get(other, q.id), { code: 'not_found' });
    assert.throws(() => s.app.services.quotes.create(other, req), { code: 'validation_failed' }); // ws_local asset ids are unknown in ws_other
    assert.equal(s.app.services.generations.list(other).length, 0);
    assert.notEqual(fixtures(s.app).ember.id, s.app.services.assets.list(other).find((a) => a.fixture_key === 'ember').id);
  } finally { s.done(); }
});

test('O10: records persist across restart and a running job resumes from its lease', () => {
  const t = tempDir();
  const clock = manualClock();
  try {
    let { app } = testApp(t.dir, {}, clock);
    const fx = fixtures(app);
    const req = swapRequest(fx);
    const q = app.services.quotes.create(app.ctx('mcp', 'c'), req);
    const { generation: g } = app.services.generations.submit(app.ctx('mcp', 'c'), { quote_id: q.id, request: req, approved_total: '0.20' });
    run(app, clock, 2000);
    assert.equal(app.services.generations.get(app.ctx('ui'), g.id).state, 'running');
    app.close(); // simulated crash: lease still held by the old worker

    ({ app } = testApp(t.dir, {}, clock));
    const before = app.services.generations.get(app.ctx('ui'), g.id);
    assert.equal(before.state, 'running');
    assert.equal(before.quote_id, q.id);
    run(app, clock, 1000); // lease not yet expired: nothing claims it
    run(app, clock, 6000);
    const after = app.services.generations.get(app.ctx('ui'), g.id);
    assert.equal(after.state, 'ready');
    assert.ok(after.events.some((e) => e.type === 'worker.recovered_lease'));
    assert.equal(after.attempts.length, 1, 'resumed, not resubmitted');
    app.close();
  } finally { t.cleanup(); }
});
