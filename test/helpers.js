import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createApp } from '../src/app.js';
import { manualClock } from '../src/core/clock.js';

export function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'tramela-test-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** App with a manual clock: nothing moves until the test advances time and ticks. */
export function testApp(dataDir, overrides = {}, clock = manualClock()) {
  const app = createApp({ dataDir, mockQueueMs: 1000, mockRunMs: 4000, leaseMs: 5000, quoteTtlSeconds: 900, ...overrides }, { clock });
  return { app, clock };
}

export function fixtures(app) {
  const all = app.services.assets.list(app.ctx('system'));
  const by = (k) => all.find((a) => a.fixture_key === k);
  return { twoFigures: by('two-figures'), drill: by('failure-drill'), ember: by('ember'), moss: by('moss') };
}

export function swapRequest(fx, ref = fx.ember) {
  return { source_asset_id: fx.twoFigures.id, mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: ref.id }, { figure: 'fig_b', action: 'preserve' }] };
}

/** Advance the manual clock in steps, ticking the worker each time. */
export function run(app, clock, ms, step = 250) {
  for (let t = 0; t < ms; t += step) { clock.advance(step); app.worker.tick(); }
}

export function freePort() {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}
