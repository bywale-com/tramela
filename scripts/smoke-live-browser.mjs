// v0.3 browser + MCP smoke against FAKE Pruna (never the real API).
//   npm run smoke:live
// Phase A runs with the approved-run settings (budget $0.30, p-video-replace@720p only, 1 prediction):
//   uploads with attestation → live estimate + approval → indeterminate run → AI-generated output →
//   history engine/cost → restart → same MP4 in the browser and over MCP, no Pruna request after restart.
// Phase B (budget $5, no caps): blocked by moderation → live retry confirmation → new attempt → ready.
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
import { startFakePruna } from '../test/fake-pruna.js';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = join(ROOT, 'smoke-output');
mkdirSync(OUT, { recursive: true });
const MEDIA = (f) => join(ROOT, 'fixtures/media', f);

function loadPlaywright() {
  const req = createRequire(import.meta.url);
  try { return req('playwright'); } catch { /* fall through */ }
  return createRequire(join(execSync('npm root -g').toString().trim(), 'noop.js'))('playwright');
}
const { chromium } = loadPlaywright();

let failures = 0;
const step = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };
const sha = (b) => createHash('sha256').update(b).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

async function startServer(env, base) {
  const child = spawn(process.execPath, ['--use-env-proxy', '--no-warnings=ExperimentalWarning', 'src/main.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.output = () => out;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/healthz`)).ok) return child; } catch { /* not yet */ }
    await sleep(100);
  }
  throw new Error(`server failed to start\n${out}`);
}
const stop = (child) => new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); });

async function setup(fake, extra) {
  const port = await freePort();
  const dataDir = mkdtempSync(join(tmpdir(), 'tramela-live-smoke-'));
  const base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, TRAMELA_DATA_DIR: dataDir, TRAMELA_PORT: String(port), TRAMELA_LEASE_MS: '2000',
    PRUNA_API_KEY: fake.apiKey, TRAMELA_PRUNA_BASE_URL: fake.baseUrl, TRAMELA_PRUNA_POLL_MS: '700', ...extra };
  return { base, env, dataDir, server: await startServer(env, base) };
}

const browser = await chromium.launch();
const errors = [];
const fakeA = await startFakePruna({ apiKey: 'fake-smoke-key', pollsUntilDone: 3 });
const fakeB = await startFakePruna({ apiKey: 'fake-smoke-key-b', pollsUntilDone: 1 });
const fakeC = await startFakePruna({ apiKey: 'fake-smoke-key-c', pollsUntilDone: 1 });
let A, B, C;
try {
  // ======================= Phase A =======================
  A = await setup(fakeA, { TRAMELA_LIVE_BUDGET_USD: '0.30', TRAMELA_LIVE_ENGINES: 'pruna:p-video-replace@720p', TRAMELA_LIVE_MAX_PREDICTIONS: '1' });
  const page = await browser.newPage({ viewport: { width: 1360, height: 900 } });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${A.base}/#/library`);
  await page.waitForSelector('[data-upload=source_video]');
  const line = () => page.textContent('[data-testid=live-line]');
  step(/Pruna · \$0\.00 of \$0\.30 used/.test(await line()), `nav live line: "${await line()}"`);

  // Upload source clip
  await page.click('[data-upload=source_video]');
  step(await page.evaluate(() => document.activeElement?.id === 'upload-file'), 'opening the upload panel focuses the file input');
  await page.setInputFiles('#upload-file', MEDIA('two-figures.mp4'));
  step(await page.isDisabled('#upload-btn'), 'Upload disabled until the rights box is ticked');
  await page.fill('#upload-label', 'Uploaded two-person clip');
  await page.check('#upload-rights');
  await page.click('#upload-btn');
  await page.waitForSelector('.row.selected[data-asset]');
  const srcRow = await page.textContent('.row.selected');
  step(/Uploaded two-person clip/.test(srcRow) && /Uploaded/.test(srcRow) && /Rights attested/.test(srcRow), 'uploaded clip appears tagged Uploaded + Rights attested');
  const det = await page.textContent('#details-body');
  step(/Rights attestation/.test(det) && /4 s/.test(det) && /UI/.test(det), 'details panel shows duration and the attestation (surface UI)');

  // Upload reference with an Escape-cancel first
  await page.click('[data-upload=reference_image]');
  await page.keyboard.press('Escape');
  step(await page.evaluate(() => document.activeElement?.dataset?.upload === 'reference_image' && !document.querySelector('.panel')), 'Esc closes the panel and returns focus to its button');
  await page.click('[data-upload=reference_image]');
  await page.setInputFiles('#upload-file', MEDIA('ref-moss.png'));
  await page.fill('#upload-label', 'Uploaded reference');
  await page.check('#upload-rights');
  await page.click('#upload-btn');
  await page.waitForFunction(() => /Uploaded reference/.test(document.querySelector('.row.selected')?.textContent || ''), null, { timeout: 10000 }).catch(() => {});
  step(/Uploaded reference/.test(await page.textContent('.row.selected')), 'reference uploaded and selected');
  await page.screenshot({ path: join(OUT, 'v03-library.png') });

  // Compose
  const srcId = await page.evaluate(() => [...document.querySelectorAll('[data-asset]')].find((r) => r.textContent.includes('Uploaded two-person clip')).dataset.asset);
  await page.evaluate((id) => { sessionStorage.setItem('tramela.draft.v1', JSON.stringify({ source: id })); }, srcId);
  await page.goto(`${A.base}/#/swap`);
  await page.waitForSelector('.fig-row');
  await page.click('.fig-row:nth-of-type(1) [data-act=replace]');
  const refVal = await page.evaluate(() => [...document.querySelector('.fig-row select').options].find((o) => o.textContent.includes('Uploaded reference')).value);
  await page.selectOption('.fig-row select', refVal);
  const pro = page.locator('.engine-list [data-id="pruna:p-video-2-pro-replace"]');
  step(await pro.getAttribute('aria-disabled') === 'true' && /not enabled for this run/i.test(await pro.textContent()), 'Pro engine shown but disabled ("not enabled for this run")');
  await pro.click({ force: true });
  step(await page.getAttribute('.engine-list [data-id=mock]', 'aria-checked') === 'true', 'clicking the disabled engine does not select it');
  await page.click('.engine-list [data-id="pruna:p-video-replace"]');
  const opts = await page.$$eval('[data-focus-key=resolution] option', (os) => os.map((o) => `${o.value}:${o.disabled}`));
  step(opts.join() === '720p:false,1080p:true', `resolution options ${opts.join()} (1080p disabled)`);
  await page.fill('textarea[data-focus-key=instruction]', 'Keep the jacket colour.');
  await page.locator('textarea[data-focus-key=instruction]').blur();
  step(/23 \/ 500/.test(await page.textContent('#instr-count')), 'instruction counter');
  await page.click('[data-focus-key=estimate]');
  await page.waitForSelector('[aria-label="Live estimate"]');
  const est = await page.textContent('[aria-label="Live estimate"]');
  step(/LIVE ESTIMATE/.test(est) && /about \$0\.12 USD/.test(est) && /4 billable s × \$0\.03\/s · p-video-replace · 720p/.test(est), 'LIVE ESTIMATE about $0.12 with breakdown');
  step(/Budget after this run: about \$0\.18 of \$0\.30 left/.test(await page.textContent('[data-testid=budget-line]')), 'budget line shows $0.18 of $0.30 left');
  step(await page.isDisabled('#submit-btn'), 'submit disabled until the approval box is ticked');
  await page.check('#approve-charge');
  step(!(await page.isDisabled('#submit-btn')), 'ticking approval enables submit');
  await page.fill('textarea[data-focus-key=instruction]', 'Keep the jacket colour!');
  await page.locator('textarea[data-focus-key=instruction]').blur();
  step(await page.isDisabled('#submit-btn') && /Out of date/.test(await page.textContent('#est-state')), 'editing inputs clears approval and marks the estimate out of date');
  await page.fill('textarea[data-focus-key=instruction]', 'Keep the jacket colour.');
  await page.locator('textarea[data-focus-key=instruction]').blur();
  step(!(await page.isChecked('#approve-charge')) && await page.isDisabled('#submit-btn'), 'estimate current again but approval must be re-ticked');
  await page.screenshot({ path: join(OUT, 'v03-live-estimate.png') });
  await page.check('#approve-charge');
  await page.click('#submit-btn');
  await page.waitForURL(/#\/generations\//);
  const genId = page.url().split('/').pop();
  await page.waitForSelector('#live-phase');
  step(/Pruna · p-video-replace · 720p/.test(await page.textContent('[data-testid=engine-tag]')), 'engine tag on the generation page');
  step(await page.$('.progress.indeterminate') !== null, 'live run shows an indeterminate bar');
  const phases = new Set();
  for (let i = 0; i < 80; i++) {
    const t = await page.$('#live-phase');
    if (!t) break;
    phases.add((await t.textContent()).replace(/\s\d+:\d\d$/, ''));
    await sleep(100);
  }
  await page.waitForSelector('[data-state=ready]', { timeout: 20000 });
  step([...phases].some((p) => /Submitted to Pruna/.test(p)), `phase line seen: ${[...phases].join(' | ')}`);
  const outTxt = await page.textContent('#o');
  const cap = await page.textContent('#cap');
  step(/AI-generated/.test(outTxt) && !/MOCK/.test(outTxt) && /AI-generated with Pruna p-video-replace\./.test(cap), 'ready output tagged AI-generated (not MOCK) with caption');
  const predictionId = (await page.textContent('[data-testid=prediction-id]')).trim();
  step(predictionId === [...fakeA.predictions.keys()][0], `details show prediction ${predictionId}`);
  const outSha = (await page.textContent('[data-testid=output-sha]')).trim();
  step(outSha === sha(fakeA.outputBytes), 'output SHA-256 matches the bytes fake Pruna delivered');
  await page.screenshot({ path: join(OUT, 'v03-live-ready.png') });
  await page.waitForFunction(() => /\$0\.12 of \$0\.30/.test(document.querySelector('[data-testid=live-line]')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
  step(/\$0\.12 of \$0\.30 used/.test(await line()), `nav line updated: "${await line()}"`);

  await page.goto(`${A.base}/#/history`);
  await page.waitForSelector(`[data-gen-row="${genId}"]`);
  const histRow = await page.textContent(`[data-gen-row="${genId}"]`);
  step(/p-video-replace/.test(histRow) && /about \$0\.12/.test(histRow), 'History shows engine and estimated cost');

  // Restart and re-read without Pruna.
  await stop(A.server);
  const before = fakeA.requests.length;
  A.server = await startServer(A.env, A.base);
  await page.goto(`${A.base}/#/generations/${genId}`);
  await page.waitForSelector('[data-state=ready]');
  const uiSha = (await page.textContent('[data-testid=output-sha]')).trim();
  const src = await page.getAttribute('video.player', 'src');
  const bytes = Buffer.from(await page.evaluate(async (u) => [...new Uint8Array(await (await fetch(u)).arrayBuffer())], src));
  await page.waitForFunction(() => document.querySelector('video.player')?.readyState >= 1, null, { timeout: 10000 }).then(() => true, () => false)
    .then((ok) => step(ok, 'browser loaded the saved MP4 after restart'));
  const mcp = new Client({ name: 'live-smoke-mcp', version: '1.0.0' });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(`${A.base}/mcp`)));
  const g = JSON.parse((await mcp.callTool({ name: 'tramela_get_generation', arguments: { generation_id: genId } })).content[0].text).generation;
  const vid = g.outputs.find((o) => o.kind === 'output_video');
  const art = await mcp.callTool({ name: 'tramela_get_artifact', arguments: { asset_id: vid.asset_id } });
  const mcpSha = sha(Buffer.from(art.content.find((c) => c.type === 'resource').resource.blob, 'base64'));
  step(uiSha === outSha && sha(bytes) === outSha && mcpSha === outSha, 'after restart, browser and MCP read the same MP4 (same SHA-256)');
  const capRes = JSON.parse((await mcp.callTool({ name: 'tramela_quote_object_swap', arguments: { ...g.request, seed: 9 } })).content[0].text).quote;
  const sub2 = await mcp.callTool({ name: 'tramela_submit_generation', arguments: { quote_id: capRes.id, request: { ...g.request, seed: 9 }, approved_total: capRes.estimate.total } });
  step(/prediction_limit_reached/.test(sub2.content[0].text), 'a second live submit is refused (prediction_limit_reached)');
  await mcp.close();
  await sleep(1000);
  step(fakeA.requests.length === before, `no Pruna request after restart (${fakeA.requests.length - before})`);
  step(!A.server.output().includes(fakeA.apiKey), 'API key never logged');

  // ======================= Phase B =======================
  B = await setup(fakeB, { TRAMELA_LIVE_BUDGET_USD: '5' });
  const mcpB = new Client({ name: 'live-smoke-mcp-b', version: '1.0.0' });
  await mcpB.connect(new StreamableHTTPClientTransport(new URL(`${B.base}/mcp`)));
  const call = async (name, args) => JSON.parse((await mcpB.callTool({ name, arguments: args })).content[0].text);
  const assets = (await call('tramela_list_assets', {})).assets;
  const two = assets.find((a) => a.fixture_key === 'two-figures');
  const moss = assets.find((a) => a.fixture_key === 'moss');
  const reqB = { source_asset_id: two.id, engine: 'pruna:p-video-2-pro-replace', instruction: '[fake:block]', mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: moss.id }, { figure: 'fig_b', action: 'preserve' }] };
  const qB = (await call('tramela_quote_object_swap', reqB)).quote;
  const gB = (await call('tramela_submit_generation', { quote_id: qB.id, request: reqB, approved_total: qB.estimate.total })).generation;
  await mcpB.close();
  await page.goto(`${B.base}/#/generations/${gB.id}`);
  await page.waitForSelector('[data-state=failed]', { timeout: 20000 });
  const blockedMsg = await page.textContent('.err[role=alert]');
  step(/provider_blocked/.test(blockedMsg) && /test_category/.test(blockedMsg), `blocked run shows code and categories: "${blockedMsg}"`);
  await page.click('#retry-btn');
  await page.waitForSelector('.confirm');
  const conf = await page.textContent('.confirm');
  step(/new Pruna job and a new charge of about \$0\.40/.test(conf) && /Budget left after: about \$4\.20/.test(conf), 'live retry asks for confirmation with charge and budget left');
  step(await page.evaluate(() => document.activeElement?.id === 'confirm-tick'), 'focus moves to the confirmation checkbox');
  step(await page.isDisabled('#confirm-retry'), 'Confirm retry disabled until ticked');
  await page.keyboard.press('Escape');
  step(!(await page.$('.confirm')) && await page.evaluate(() => document.activeElement?.id === 'retry-btn'), 'Esc cancels the confirmation');
  const predsBefore = fakeB.count('POST', '/v1/predictions');
  await page.click('#retry-btn');
  await page.check('#confirm-tick');
  await page.screenshot({ path: join(OUT, 'v03-live-retry-confirm.png') });
  // Change the fake so attempt 2 succeeds: the marker is in the instruction, so clear the block flag on new predictions.
  const origSet = fakeB.predictions.set.bind(fakeB.predictions);
  fakeB.predictions.set = (k, v) => origSet(k, { ...v, markers: { ...v.markers, block: false } });
  await page.click('#confirm-retry');
  await page.waitForSelector('[data-state=ready]', { timeout: 20000 });
  step(fakeB.count('POST', '/v1/predictions') === predsBefore + 1, 'confirmed retry made exactly one new prediction and reached Ready');

  // ======================= Phase C =======================
  // Approved-run settings; the one create is definitively rejected. Money is released, the allowance is not.
  C = await setup(fakeC, { TRAMELA_LIVE_BUDGET_USD: '0.30', TRAMELA_LIVE_ENGINES: 'pruna:p-video-replace@720p', TRAMELA_LIVE_MAX_PREDICTIONS: '1' });
  const mcpC = new Client({ name: 'live-smoke-mcp-c', version: '1.0.0' });
  await mcpC.connect(new StreamableHTTPClientTransport(new URL(`${C.base}/mcp`)));
  const callC = async (name, args) => JSON.parse((await mcpC.callTool({ name, arguments: args })).content[0].text);
  const assetsC = (await callC('tramela_list_assets', {})).assets;
  const reqC = { source_asset_id: assetsC.find((a) => a.fixture_key === 'two-figures').id, engine: 'pruna:p-video-replace', instruction: '[fake:input400]',
    mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: assetsC.find((a) => a.fixture_key === 'moss').id }, { figure: 'fig_b', action: 'preserve' }] };
  const qC = (await callC('tramela_quote_object_swap', reqC)).quote;
  const gC = (await callC('tramela_submit_generation', { quote_id: qC.id, request: reqC, approved_total: qC.estimate.total })).generation;
  await page.goto(`${C.base}/#/generations/${gC.id}`);
  await page.waitForSelector('[data-state=failed]', { timeout: 20000 });
  const rejMsg = await page.textContent('.err[role=alert]');
  step(/provider_input_rejected/.test(rejMsg) && !/UPSTREAM|duration out of range/.test(rejMsg), `rejection shown with local copy only: "${rejMsg}"`);
  const liveC = (await callC('tramela_list_capabilities', {})).live;
  step(liveC.committed_usd === '0.00' && liveC.predictions_sent === 1, `after the rejection: committed $${liveC.committed_usd}, requests sent ${liveC.predictions_sent} of 1`);
  await page.click('#retry-btn');
  await page.waitForSelector('.confirm');
  step(/prediction requests \(1\) has been used, rejected requests included/.test(await page.textContent('.confirm')) && await page.isDisabled('#confirm-retry'), 'UI retry is blocked by the used allowance');
  const retryC = await mcpC.callTool({ name: 'tramela_retry_generation', arguments: { generation_id: gC.id, approved_total: qC.estimate.total } });
  const q2C = (await callC('tramela_quote_object_swap', { ...reqC, instruction: 'second try' })).quote;
  const sub2C = await mcpC.callTool({ name: 'tramela_submit_generation', arguments: { quote_id: q2C.id, request: { ...reqC, instruction: 'second try' }, approved_total: q2C.estimate.total } });
  step(/prediction_limit_reached/.test(retryC.content[0].text) && /prediction_limit_reached/.test(sub2C.content[0].text), 'MCP retry and new submit both refused (prediction_limit_reached)');
  await mcpC.close();
  await sleep(1500);
  step(fakeC.count('POST', '/v1/predictions') === 1, `exactly one create request reached fake Pruna (${fakeC.count('POST', '/v1/predictions')})`);
  await page.click('#live-status');
  step(/Requests sent\s*1 of 1 allowed/.test(await page.textContent('#details-body')), 'live details show "Requests sent 1 of 1 allowed"');
} catch (err) {
  step(false, `smoke aborted: ${err.message}`);
} finally {
  step(errors.length === 0, `no page errors${errors.length ? `: ${errors.join(' | ')}` : ''}`);
  await browser.close();
  for (const s of [A, B, C]) if (s) { if (s.server.exitCode === null) await stop(s.server); rmSync(s.dataDir, { recursive: true, force: true }); }
  await fakeA.close(); await fakeB.close(); await fakeC.close();
  const offOrigin = [fakeA, fakeB, fakeC].reduce((n, f) => n + f.elsewhereRequests.length, 0);
  step(offOrigin === 0, 'no request reached any other origin');
}
console.log(failures ? `\nLive browser smoke (fake Pruna): ${failures} step(s) FAILED` : '\nLive browser smoke (fake Pruna): all steps passed');
process.exit(failures ? 1 : 0);
