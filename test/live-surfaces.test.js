// v0.3 end to end over real transports against fake Pruna, configured exactly like the one
// approved live run (PRD v0.3 V11): budget $0.30, p-video-replace@720p only, one prediction.
// Upload over HTTP and MCP → live quote and submit over MCP → ready → restart → the UI route and
// MCP both read the same locally saved MP4, and fake Pruna sees no request after the restart.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { tempDir, freePort } from './helpers.js';
import { startFakePruna } from './fake-pruna.js';

const ROOT = new URL('..', import.meta.url).pathname;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const media = (f) => readFileSync(new URL(`../fixtures/media/${f}`, import.meta.url));
let tmp, port, base, env, server, fake;

function startServer() {
  const child = spawn(process.execPath, ['--use-env-proxy', '--no-warnings=ExperimentalWarning', 'src/main.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.output = () => out;
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const check = async () => {
      try { const r = await fetch(`${base}/healthz`); if (r.ok) return resolve(child); } catch { /* not yet */ }
      if (Date.now() - t0 > 10000) return reject(new Error(`server did not start:\n${out}`));
      setTimeout(check, 100);
    };
    check();
  });
}
const stopServer = (child) => new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); });
async function mcpHttp(name) {
  const c = new Client({ name, version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  return c;
}
async function tool(client, name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  return { r, isError: !!r.isError, data: JSON.parse(r.content.find((c) => c.type === 'text').text) };
}
const ui = (path, opts = {}) => fetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', 'X-Tramela-Client': 'ui', ...(opts.headers || {}) } });

before(async () => {
  fake = await startFakePruna({ apiKey: 'fake-surface-key' });
  tmp = tempDir();
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  env = {
    ...process.env, TRAMELA_DATA_DIR: tmp.dir, TRAMELA_PORT: String(port), TRAMELA_LEASE_MS: '1000', TRAMELA_WORKER_TICK_MS: '100',
    PRUNA_API_KEY: fake.apiKey, TRAMELA_PRUNA_BASE_URL: fake.baseUrl, TRAMELA_PRUNA_POLL_MS: '200',
    TRAMELA_LIVE_BUDGET_USD: '0.30', TRAMELA_LIVE_ENGINES: 'pruna:p-video-replace@720p', TRAMELA_LIVE_MAX_PREDICTIONS: '1',
  };
  server = await startServer();
});
after(async () => {
  if (server && server.exitCode === null) await stopServer(server);
  await fake.close();
  tmp.cleanup();
});

test('V2/V3/V11 over HTTP + MCP: upload, one live run, restart, same MP4 from both surfaces, no further Pruna request', async () => {
  // UI upload (raw body + headers)
  const noRights = await ui('/api/assets', { method: 'POST', body: media('two-figures.mp4'), headers: { 'Content-Type': 'application/octet-stream', 'X-Asset-Kind': 'source_video', 'X-Asset-Filename': 'take.mp4' } });
  assert.equal(noRights.status, 422);
  assert.equal((await noRights.json()).error.code, 'rights_attestation_required');
  const up = await ui('/api/assets', {
    method: 'POST', body: media('two-figures.mp4'),
    headers: { 'Content-Type': 'application/octet-stream', 'X-Asset-Kind': 'source_video', 'X-Asset-Filename': 'take.mp4', 'X-Asset-Label': encodeURIComponent('Café take'),
      'X-Rights-Attestation': 'yes', 'X-Figures': encodeURIComponent(JSON.stringify([{ label: 'Host', position: 'left' }, { label: 'Guest', position: 'right' }])) },
  });
  assert.equal(up.status, 201);
  const source = (await up.json()).asset;
  assert.equal(source.label, 'Café take');
  assert.equal(source.origin, 'upload');

  const c = await mcpHttp('live-surface-test');
  const caps = (await tool(c, 'tramela_list_capabilities')).data;
  assert.equal(caps.live.configured, true);
  assert.equal(caps.live.budget_usd, '0.30');
  assert.equal(caps.engines.find((e) => e.id === 'pruna:p-video-2-pro-replace').available, false);

  // MCP upload (base64)
  const ref = (await tool(c, 'tramela_upload_asset', { kind: 'reference_image', filename: 'me.png', label: 'Me', content_base64: media('ref-ember.png').toString('base64'), rights_attestation: true })).data.asset;
  assert.equal(ref.media_type, 'image/png');

  const req = { source_asset_id: source.id, engine: 'pruna:p-video-replace', mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: ref.id }, { figure: 'fig_b', action: 'preserve' }] };
  assert.equal((await tool(c, 'tramela_quote_object_swap', { ...req, engine: 'pruna:p-video-2-pro-replace' })).data.error.code, 'live_engine_not_enabled');
  const quote = (await tool(c, 'tramela_quote_object_swap', req)).data.quote;
  assert.equal(quote.estimate.label, 'LIVE ESTIMATE');
  assert.equal(quote.estimate.total, '0.12');
  assert.equal(quote.budget.remaining_after_usd, '0.18');
  const { generation } = (await tool(c, 'tramela_submit_generation', { quote_id: quote.id, request: req, approved_total: '0.12' })).data;

  let g;
  for (let t0 = Date.now(); ; await sleep(150)) {
    g = (await tool(c, 'tramela_get_generation', { generation_id: generation.id })).data.generation;
    if (['ready', 'failed'].includes(g.state)) break;
    if (Date.now() - t0 > 20000) throw new Error(`timeout in ${g.state}/${g.provider.phase}`);
  }
  assert.equal(g.state, 'ready', JSON.stringify(g.error));
  assert.equal(fake.count('POST', '/v1/predictions'), 1);

  // A second paid run is refused by the prediction cap.
  const q2 = (await tool(c, 'tramela_quote_object_swap', { ...req, seed: 1 })).data.quote;
  assert.equal((await tool(c, 'tramela_submit_generation', { quote_id: q2.id, request: { ...req, seed: 1 }, approved_total: '0.12' })).data.error.code, 'prediction_limit_reached');
  await c.close();

  const video = g.outputs.find((o) => o.kind === 'output_video');
  const beforeSha = video.sha256;
  assert.equal(beforeSha, sha(fake.outputBytes));

  // Restart; nothing below may reach Pruna.
  await stopServer(server);
  const requestsAtRestart = fake.requests.length;
  server = await startServer();
  assert.match(server.output(), /LIVE Pruna enabled · budget \$0\.30 · committed \$0\.12/);

  const viaUi = await ui(`/api/generations/${generation.id}`).then((r) => r.json());
  assert.equal(viaUi.generation.state, 'ready');
  assert.equal(viaUi.generation.provider.prediction_id, g.provider.prediction_id);
  const uiVideo = viaUi.generation.outputs.find((o) => o.kind === 'output_video');
  assert.equal(uiVideo.asset_id, video.asset_id);
  const bytes = Buffer.from(await (await fetch(`${base}${uiVideo.content_url}`)).arrayBuffer());
  assert.equal(sha(bytes), beforeSha);

  const c2 = await mcpHttp('live-surface-test-after-restart');
  const art = await c2.callTool({ name: 'tramela_get_artifact', arguments: { asset_id: video.asset_id } });
  const blob = art.content.find((x) => x.type === 'resource').resource.blob;
  assert.equal(sha(Buffer.from(blob, 'base64')), beforeSha);
  const ws = (await tool(c2, 'tramela_list_capabilities')).data.live;
  assert.equal(ws.committed_usd, '0.12');
  assert.equal(ws.predictions_committed, 1);
  await c2.close();
  await sleep(1500); // give the worker time to (wrongly) touch Pruna
  assert.equal(fake.requests.length, requestsAtRestart, 'no Pruna request after restart');
  assert.ok(!server.output().includes(fake.apiKey), 'key never logged');
});
