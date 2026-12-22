// Browser smoke test: drives a real Chromium through the v0.1 outcomes.
//   npm run smoke:browser                 # starts its own server on a temp data dir (includes restart step)
//   npm run smoke:browser -- --url http://127.0.0.1:4317   # against an already running server (no restart step)
// Needs Playwright with a Chromium build. It is resolved from the project, then from the global npm root.
// Screenshots (synthetic fixtures only) go to smoke-output/ (git-ignored).
import { createRequire } from 'node:module';
import { execSync, spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const ROOT = new URL('..', import.meta.url).pathname;
const args = process.argv.slice(2);
const external = args.includes('--url') ? args[args.indexOf('--url') + 1] : null;
const OUT = join(ROOT, 'smoke-output');
mkdirSync(OUT, { recursive: true });

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  try { return req('playwright'); } catch { /* fall through */ }
  const globalRoot = execSync('npm root -g').toString().trim();
  return createRequire(join(globalRoot, 'noop.js'))('playwright');
}
const { chromium } = loadPlaywright();

let failures = 0;
const results = [];
const step = (ok, msg) => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); console.log(results.at(-1)); if (!ok) failures++; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- server management (only when we start our own) ----------
let base = external;
let dataDir = null;
let server = null;
let env = null;
const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
async function startServer() {
  const child = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', 'src/main.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) return child; } catch { /* not yet */ }
    await sleep(100);
  }
  throw new Error(`server failed to start\n${out}`);
}
const stopServer = (signal) => new Promise((resolve) => { server.once('exit', resolve); server.kill(signal); });

if (!external) {
  const port = await freePort();
  dataDir = mkdtempSync(join(tmpdir(), 'tramela-smoke-'));
  base = `http://127.0.0.1:${port}`;
  env = { ...process.env, TRAMELA_DATA_DIR: dataDir, TRAMELA_PORT: String(port), TRAMELA_MOCK_QUEUE_MS: '1500', TRAMELA_MOCK_RUN_MS: '4000', TRAMELA_LEASE_MS: '2000', PRUNA_API_KEY: '', TRAMELA_LIVE_BUDGET_USD: '0' };
  server = await startServer();
  console.log(`started server at ${base} (temp data dir)`);
} else {
  console.log(`using running server at ${base}`);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
const page = await ctx.newPage();
const consoleErrors = [];
let outage = false; // network errors are expected only while the server is deliberately down
page.on('pageerror', (e) => consoleErrors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !(outage && /ERR_CONNECTION_REFUSED/.test(m.text()))) consoleErrors.push(m.text()); });
const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: false });
const api = async (path) => (await page.request.get(`${base}${path}`)).json();

try {
  // ---- O12: future capabilities are disabled, not routes ----
  await page.goto(`${base}/#/swap`);
  await page.waitForSelector('[role=radio][data-id]');
  const later = await page.$$eval('.nav-item.disabled', (els) => els.map((e) => ({ text: e.textContent, tag: e.tagName, dis: e.getAttribute('aria-disabled') })));
  step(later.length === 2 && later.every((l) => l.tag === 'LI' && l.dis === 'true' && /Not in v0\.3/.test(l.text)), 'Motion Transfer and Prompt-to-Video shown only as disabled "Not in v0.3" items (O12)');

  // ---- Invalid states block quoting ----
  await page.getByRole('radio', { name: /Two figures/ }).click();
  step(await page.getByRole('button', { name: 'Get estimate' }).isDisabled(), 'Get estimate disabled until a figure is set to Replace');
  step(await page.getByText('Choose at least one figure to replace.').isVisible(), 'inline error: choose at least one figure to replace');
  await page.click('[data-focus-key="act-fig_a-replace"]');
  step(await page.getByText('Pick a reference for Figure A.').isVisible(), 'inline error: pick a reference');
  await page.selectOption('[data-focus-key="ref-fig_a"]', { label: 'Ember (synthetic)' });

  // ---- O1: quote ----
  const before = (await api('/api/generations?limit=200')).generations.length;
  await page.getByRole('button', { name: 'Get estimate' }).click();
  await page.waitForSelector('[data-testid=estimate-total]');
  const estText = await page.textContent('.estimate');
  step(/MOCK ESTIMATE · no charge/.test(estText) && /0\.20 MOCK-USD/.test(estText) && /Expires in 1[45]:\d\d/.test(estText), `mock estimate shown: "${estText.replace(/\s+/g, ' ').trim().slice(0, 110)}…" (O1)`);
  step((await api('/api/generations?limit=200')).generations.length === before, 'quoting created no generation (O1)');
  await shot('01-estimate');

  // ---- O6 (UI): edits after quoting mark the estimate out of date ----
  await page.getByLabel('Audio').uncheck();
  step(await page.getByText('Out of date: inputs changed since this estimate.').isVisible() && await page.locator('#submit-btn').isDisabled(), 'changing inputs marks estimate Out of date and disables submit (O6)');
  await page.getByLabel('Audio').check();
  step(!(await page.locator('#submit-btn').isDisabled()), 'restoring the quoted inputs makes the estimate current again');

  // ---- O9: the draft and estimate survive reload ----
  await page.reload();
  await page.waitForSelector('[data-testid=estimate-total]');
  step(await page.locator('[data-focus-key="ref-fig_a"]').inputValue() !== '' && !(await page.locator('#submit-btn').isDisabled()), 'draft form and current estimate restored after reload (O9)');

  // ---- O2/O7: explicit submit; double click creates one generation ----
  await page.locator('#submit-btn').dblclick();
  await page.waitForURL(/#\/generations\/gen_/);
  const genId = page.url().split('/').pop();
  const seen = new Set();
  for (let i = 0; i < 120; i++) {
    const s = await page.getAttribute('[data-state]', 'data-state').catch(() => null);
    if (s) seen.add(s);
    if (s === 'ready') break;
    await sleep(100);
  }
  step(['queued', 'running', 'ready'].every((s) => seen.has(s)), `UI showed ${[...seen].join(' → ')} without manual refresh (O2)`);
  const after = (await api('/api/generations?limit=200')).generations;
  step(after.length === before + 1, `double-click submit created exactly one generation (${genId}) (O7)`);

  // ---- O3: output playable + download hash ----
  await page.waitForSelector('video.player');
  const caption = await page.textContent('.caption');
  const shownSha = await page.textContent('[data-testid=output-sha]');
  const dl = await page.getAttribute('a:has-text("Download video")', 'href');
  const bytes = await (await page.request.get(`${base}${dl}`)).body();
  step(/Mock output: not a character replacement/.test(caption) && sha(bytes) === shownSha.trim(), `output video labelled mock; downloaded bytes sha256 ${shownSha.slice(0, 12)}… match details panel (O3)`);
  const canPlay = await page.$eval('video.player', (v) => new Promise((res) => { if (v.readyState >= 1) return res(true); v.addEventListener('loadedmetadata', () => res(true)); v.addEventListener('error', () => res(false)); setTimeout(() => res(v.readyState >= 1), 5000); }));
  step(canPlay, 'browser loaded the output video metadata (playable)');
  await shot('02-ready');

  // ---- O9: refresh on the generation page ----
  await page.reload();
  await page.waitForSelector('.badge.ready');
  step(true, 'generation page shows Ready after reload (O9)');

  // ---- O5: MCP-originated generation shows up in History ----
  await page.goto(`${base}/#/history`);
  await page.waitForSelector('table.hist');
  const mcp = new Client({ name: 'browser-smoke-mcp', version: '1.0.0' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
  const call = async (name, a) => JSON.parse((await mcp.callTool({ name, arguments: a })).content[0].text);
  const assets = (await call('tramela_list_assets', {})).assets;
  const req = { source_asset_id: assets.find((a) => a.fixture_key === 'two-figures').id, mappings: [{ figure: 'fig_a', action: 'preserve' }, { figure: 'fig_b', action: 'replace', reference_asset_id: assets.find((a) => a.fixture_key === 'moss').id }] };
  const { quote } = await call('tramela_quote_object_swap', req);
  const { generation: mg } = await call('tramela_submit_generation', { quote_id: quote.id, request: req, approved_total: quote.estimate.total });
  await page.waitForSelector(`tr[data-gen-row="${mg.id}"]`, { timeout: 15000 });
  const rowText = await page.textContent(`tr[data-gen-row="${mg.id}"]`);
  step(/MCP · browser-smoke-mcp/.test(rowText), `MCP-submitted ${mg.id} appeared in History with origin "MCP · browser-smoke-mcp" without reload (O5/O11)`);
  // and the UI run is visible over MCP
  const viaMcp = (await call('tramela_get_generation', { generation_id: genId })).generation;
  step(viaMcp.origin === 'ui' && viaMcp.state === 'ready' && viaMcp.outputs[0].sha256 === shownSha.trim(), `UI-submitted ${genId} read over MCP with origin "ui" and same output hash (O5)`);
  await page.getByRole('radio', { name: 'MCP' }).click();
  await page.waitForURL(/origin=mcp/);
  await page.waitForSelector('.filters [data-v="mcp"][aria-checked="true"]');
  await page.waitForSelector(`tr[data-gen-row="${mg.id}"]`);
  step(!(await page.$(`tr[data-gen-row="${genId}"]`)), 'History filter MCP hides UI rows');
  await shot('03-history');
  await mcp.close();

  // ---- O8: failure drill and retry in the UI ----
  await page.goto(`${base}/#/swap`);
  await page.getByRole('button', { name: 'Clear form' }).click();
  await page.getByRole('radio', { name: /Failure drill/ }).click();
  await page.click('[data-focus-key="act-fig_a-replace"]');
  await page.selectOption('[data-focus-key="ref-fig_a"]', { label: 'Moss (synthetic)' });
  await page.getByRole('button', { name: 'Get estimate' }).click();
  await page.waitForSelector('[data-testid=estimate-total]');
  await page.locator('#submit-btn').click();
  await page.waitForSelector('.badge.failed', { timeout: 20000 });
  const errText = await page.textContent('[role=alert]');
  step(/mock_provider_unavailable/.test(errText), 'failure drill shows Failed with mock_provider_unavailable (O8)');
  await shot('04-failed');
  await page.locator('#retry-btn').click();
  await page.waitForSelector('.badge.ready', { timeout: 20000 });
  const attempts = await page.$$eval('table.attempts tbody tr', (rows) => rows.map((r) => r.children[1].textContent));
  step(attempts.join(',') === 'failed,succeeded', `Retry ran attempt 2 to Ready (attempts: ${attempts.join(', ')}) (O8)`);

  // ---- Theme + reduced motion render ----
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto(`${base}/#/history`);
  await page.waitForSelector('table.hist');
  await shot('05-history-dark-reduced-motion');

  // ---- O10: restart (own server only) ----
  if (server) {
    const { quote: q2 } = await (await page.request.post(`${base}/api/quotes`, { headers: { 'X-Tramela-Client': 'ui' }, data: { request: req } })).json();
    const sub = await (await page.request.post(`${base}/api/generations`, { headers: { 'X-Tramela-Client': 'ui' }, data: { quote_id: q2.id, request: req, approved_total: q2.estimate.total, idempotency_key: `smoke-${Date.now()}` } })).json();
    await page.goto(`${base}/#/generations/${sub.generation.id}`);
    await page.waitForSelector('.badge.running', { timeout: 10000 });
    outage = true;
    await stopServer('SIGKILL');
    await page.waitForSelector('#conn-banner:not([hidden])', { timeout: 10000 });
    step(/Can't reach Tramela/.test(await page.textContent('#conn-banner')), 'connection-loss banner shown while the server is down');
    server = await startServer();
    await page.waitForSelector('#conn-banner[hidden]', { state: 'attached', timeout: 20000 });
    outage = false;
    await page.reload();
    await page.waitForSelector('.badge.ready', { timeout: 20000 });
    const total = (await api('/api/generations?limit=200')).generations.length;
    step(total === after.length + 3, `after hard kill + restart, ${sub.generation.id} resumed to Ready and all ${total} generations persisted (O10)`);
  } else {
    console.log('SKIP  restart step (server not owned by this script)');
  }

  step(consoleErrors.length === 0, `no page errors in console${consoleErrors.length ? ': ' + consoleErrors.join(' | ') : ''}`);
} catch (err) {
  failures++;
  console.error('FAIL  aborted:', err.message);
  await shot('zz-failure').catch(() => {});
} finally {
  await browser.close();
  if (server) await stopServer('SIGTERM');
  if (dataDir) rmSync(dataDir, { recursive: true, force: true });
}
console.log(failures ? `\nBrowser smoke: ${failures} step(s) FAILED` : `\nBrowser smoke: all ${results.length} steps passed (screenshots in smoke-output/)`);
process.exit(failures ? 1 : 0);
