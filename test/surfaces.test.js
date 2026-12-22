// End-to-end over real transports: the server runs as a child process; MCP is
// exercised with the official SDK client over Streamable HTTP and stdio; the
// UI's /api is exercised over HTTP. Includes a hard-kill restart (O10).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tempDir, freePort } from './helpers.js';

const ROOT = new URL('..', import.meta.url).pathname;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let tmp, port, base, env, server;

function startServer() {
  const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/main.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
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
const stopServer = (child, signal = 'SIGTERM') => new Promise((resolve) => { child.once('exit', resolve); child.kill(signal); });

async function mcpHttp(name) {
  const c = new Client({ name, version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  return c;
}
async function tool(client, name, args = {}) {
  const r = await client.callTool({ name, arguments: args });
  return { r, isError: !!r.isError, data: JSON.parse(r.content.find((c) => c.type === 'text').text) };
}
async function waitState(client, id, states, ms = 20000) {
  const t0 = Date.now();
  for (;;) {
    const { data } = await tool(client, 'tramela_get_generation', { generation_id: id });
    if (states.includes(data.generation.state)) return data.generation;
    if (Date.now() - t0 > ms) throw new Error(`timeout: ${id} is ${data.generation.state}`);
    await sleep(150);
  }
}
const uiFetch = (path, opts = {}) => fetch(`${base}${path}`, { ...opts, headers: { 'Content-Type': 'application/json', 'X-Tramela-Client': 'ui', ...(opts.headers || {}) } });

before(async () => {
  tmp = tempDir();
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  env = { ...process.env, TRAMELA_DATA_DIR: tmp.dir, TRAMELA_PORT: String(port), TRAMELA_MOCK_QUEUE_MS: '200', TRAMELA_MOCK_RUN_MS: '1200', TRAMELA_LEASE_MS: '1000', TRAMELA_WORKER_TICK_MS: '100', PRUNA_API_KEY: '', TRAMELA_LIVE_BUDGET_USD: '0', TRAMELA_PRUNA_BASE_URL: 'http://127.0.0.1:9' };
  server = await startServer();
});
after(async () => {
  if (server && server.exitCode === null) await stopServer(server);
  tmp.cleanup();
});

test('O4/O11/O12: real MCP client over Streamable HTTP quotes, submits, polls and retrieves bytes', async () => {
  const c = await mcpHttp('surface-test-http');
  try {
    const tools = (await c.listTools()).tools.map((t) => t.name);
    assert.deepEqual(tools.sort(), ['tramela_get_artifact', 'tramela_get_generation', 'tramela_list_assets', 'tramela_list_capabilities', 'tramela_list_generations', 'tramela_quote_object_swap', 'tramela_retry_generation', 'tramela_submit_generation', 'tramela_upload_asset']);
    const caps = (await tool(c, 'tramela_list_capabilities')).data.capabilities;
    assert.deepEqual(caps.map((x) => `${x.key}:${x.status}`), ['object_swap:available', 'motion_transfer:planned', 'prompt_to_video:planned']);

    const assets = (await tool(c, 'tramela_list_assets', { kind: 'source_video' })).data.assets;
    const refs = (await tool(c, 'tramela_list_assets', { kind: 'reference_image' })).data.assets;
    const req = { source_asset_id: assets[0].id, mappings: [{ figure: 'fig_a', action: 'preserve' }, { figure: 'fig_b', action: 'replace', reference_asset_id: refs[0].id }] };
    const { quote } = (await tool(c, 'tramela_quote_object_swap', req)).data;
    assert.equal(quote.estimate.label, 'MOCK ESTIMATE');

    const sub = (await tool(c, 'tramela_submit_generation', { quote_id: quote.id, request: req, approved_total: quote.estimate.total })).data;
    assert.equal(sub.generation.origin, 'mcp');
    assert.equal(sub.generation.origin_client, 'surface-test-http');
    const g = await waitState(c, sub.generation.id, ['ready']);
    const video = g.outputs.find((o) => o.kind === 'output_video');
    const art = await c.callTool({ name: 'tramela_get_artifact', arguments: { asset_id: video.asset_id } });
    const res = art.content.find((x) => x.type === 'resource').resource;
    assert.equal(res.uri, `tramela://assets/${video.asset_id}`);
    assert.equal(sha(Buffer.from(res.blob, 'base64')), video.sha256);
    const read = await c.readResource({ uri: res.uri });
    assert.equal(sha(Buffer.from(read.contents[0].blob, 'base64')), video.sha256);

    // Same generation is visible to the UI surface with MCP origin (O5).
    const ui = await (await uiFetch(`/api/generations/${g.id}`)).json();
    assert.equal(ui.generation.origin, 'mcp');
    assert.equal(ui.generation.origin_client, 'surface-test-http');
    assert.equal(ui.generation.outputs[0].sha256, video.sha256);
    const bytes = Buffer.from(await (await fetch(`${base}${ui.generation.outputs[0].content_url}`)).arrayBuffer());
    assert.equal(sha(bytes), video.sha256);

    const errs = await tool(c, 'tramela_submit_generation', { quote_id: quote.id, request: { ...req, preserve: { audio: false } }, approved_total: quote.estimate.total });
    assert.equal(errs.isError, true);
    assert.equal(errs.data.error.code, 'quote_mismatch');
  } finally { await c.close(); }
});

test('O5/O7: a UI submission is retrievable over MCP; UI double submit creates one generation', async () => {
  const { assets } = await (await uiFetch('/api/assets')).json();
  const src = assets.find((a) => a.fixture_key === 'two-figures');
  const ref = assets.find((a) => a.fixture_key === 'moss');
  const request = { source_asset_id: src.id, mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: ref.id }, { figure: 'fig_b', action: 'preserve' }] };
  const { quote } = await (await uiFetch('/api/quotes', { method: 'POST', body: JSON.stringify({ request }) })).json();
  const body = JSON.stringify({ quote_id: quote.id, request, approved_total: quote.estimate.total, idempotency_key: 'ui-dbl' });
  const [r1, r2] = await Promise.all([uiFetch('/api/generations', { method: 'POST', body }), uiFetch('/api/generations', { method: 'POST', body })]);
  const [j1, j2] = [await r1.json(), await r2.json()];
  assert.equal(j1.generation.id, j2.generation.id);
  assert.deepEqual([j1.deduplicated, j2.deduplicated].sort(), [false, true]);

  const c = await mcpHttp('surface-test-reader');
  try {
    const list = (await tool(c, 'tramela_list_generations', { origin: 'ui' })).data.generations;
    assert.equal(list.filter((g) => g.id === j1.generation.id).length, 1);
    const g = await waitState(c, j1.generation.id, ['ready']);
    assert.equal(g.origin, 'ui');
    assert.equal(g.origin_client, null);
    const v = g.outputs.find((o) => o.kind === 'output_video');
    const art = await c.callTool({ name: 'tramela_get_artifact', arguments: { asset_id: v.asset_id } });
    assert.equal(sha(Buffer.from(art.content[1].resource.blob, 'base64')), v.sha256);
  } finally { await c.close(); }
});

test('surface guards: CSRF header, Host header, range requests', async () => {
  const noHeader = await fetch(`${base}/api/quotes`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(noHeader.status, 403);
  const { request } = await import('node:http');
  const status = await new Promise((resolve) => {
    const r = request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: { Host: 'evil.example:80', 'Content-Type': 'application/json' } }, (res) => resolve(res.statusCode));
    r.end('{}');
  });
  assert.equal(status, 403);
  const { assets } = await (await uiFetch('/api/assets')).json();
  const ranged = await fetch(`${base}${assets[0].content_url}`, { headers: { Range: 'bytes=0-99' } });
  assert.equal(ranged.status, 206);
  assert.equal((await ranged.arrayBuffer()).byteLength, 100);
  const missing = await uiFetch('/api/generations/gen_missing');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error.code, 'not_found');
});

test('O5/O8: stdio MCP process shares history and runs failure drill → retry → ready', async () => {
  const c = new Client({ name: 'surface-test-stdio', version: '1.0.0' });
  await c.connect(new StdioClientTransport({ command: process.execPath, args: ['--no-warnings=ExperimentalWarning', 'src/surfaces/mcp/stdio.js'], cwd: ROOT, env, stderr: 'ignore' }));
  try {
    const all = (await tool(c, 'tramela_list_generations')).data.generations;
    assert.ok(all.some((g) => g.origin === 'ui') && all.some((g) => g.origin === 'mcp'), 'stdio sees HTTP-side history');
    const assets = (await tool(c, 'tramela_list_assets')).data.assets;
    const drill = assets.find((a) => a.fixture_key === 'failure-drill');
    const ember = assets.find((a) => a.fixture_key === 'ember');
    const req = { source_asset_id: drill.id, mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: ember.id }] };
    const { quote } = (await tool(c, 'tramela_quote_object_swap', req)).data;
    const { generation } = (await tool(c, 'tramela_submit_generation', { quote_id: quote.id, request: req, approved_total: quote.estimate.total })).data;
    const failed = await waitState(c, generation.id, ['failed']);
    assert.equal(failed.error.code, 'mock_provider_unavailable');
    const r = (await tool(c, 'tramela_retry_generation', { generation_id: generation.id })).data;
    assert.equal(r.deduplicated, false);
    const ready = await waitState(c, generation.id, ['ready']);
    assert.equal(ready.attempts.length, 2);
    const ui = await (await uiFetch(`/api/generations/${generation.id}`)).json();
    assert.equal(ui.generation.origin_client, 'surface-test-stdio');
    assert.equal(ui.generation.state, 'ready');
  } finally { await c.close(); }
});

test('O10: hard kill mid-run, restart, and the generation resumes to ready', async () => {
  let c = await mcpHttp('surface-test-restart');
  const assets = (await tool(c, 'tramela_list_assets')).data.assets;
  const req = { source_asset_id: assets.find((a) => a.fixture_key === 'two-figures').id, mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: assets.find((a) => a.fixture_key === 'ember').id }, { figure: 'fig_b', action: 'preserve' }] };
  const { quote } = (await tool(c, 'tramela_quote_object_swap', req)).data;
  const { generation } = (await tool(c, 'tramela_submit_generation', { quote_id: quote.id, request: req, approved_total: quote.estimate.total })).data;
  await waitState(c, generation.id, ['running']);
  const countBefore = (await tool(c, 'tramela_list_generations', { limit: 200 })).data.generations.length;
  await c.close().catch(() => {});
  await stopServer(server, 'SIGKILL');

  server = await startServer();
  c = await mcpHttp('surface-test-restart-2');
  try {
    const g = await waitState(c, generation.id, ['ready'], 15000);
    assert.equal(g.attempts.length, 1);
    assert.equal(g.quote_id, quote.id);
    assert.ok(g.events.some((e) => e.type === 'worker.recovered_lease'), 'resumed by a new worker');
    assert.equal((await tool(c, 'tramela_list_generations', { limit: 200 })).data.generations.length, countBefore);
  } finally { await c.close(); }

  // Graceful restart keeps everything too.
  await stopServer(server, 'SIGTERM');
  server = await startServer();
  const after = await (await uiFetch('/api/generations?limit=200')).json();
  assert.equal(after.generations.length, countBefore);
  assert.ok(after.generations.every((g) => g.state === 'ready'));
});
