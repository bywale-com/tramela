// Real MCP client smoke test (official SDK Client). Not a REST stand-in.
//   npm run smoke:mcp                       # Streamable HTTP against a running `npm start`
//   npm run smoke:mcp -- --url http://127.0.0.1:4317/mcp
//   npm run smoke:mcp -- --stdio            # launches `src/surfaces/mcp/stdio.js` as a subprocess
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const useStdio = args.includes('--stdio');
const url = args[args.indexOf('--url') + 1] && args.includes('--url') ? args[args.indexOf('--url') + 1] : 'http://127.0.0.1:4317/mcp';
const clientName = useStdio ? 'tramela-smoke-stdio' : 'tramela-smoke-http';

const client = new Client({ name: clientName, version: '0.1.0' });
const transport = useStdio
  ? new StdioClientTransport({ command: process.execPath, args: ['--no-warnings=ExperimentalWarning', new URL('../src/surfaces/mcp/stdio.js', import.meta.url).pathname], env: { ...process.env }, stderr: 'inherit' })
  : new StreamableHTTPClientTransport(new URL(url));

let failures = 0;
const step = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) failures++; };
async function call(name, a = {}) {
  const r = await client.callTool({ name, arguments: a });
  const text = r.content.find((c) => c.type === 'text')?.text;
  return { raw: r, isError: !!r.isError, data: text ? JSON.parse(text) : null };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(id, states, timeoutMs = 30000) {
  const t0 = Date.now();
  for (;;) {
    const { data } = await call('tramela_get_generation', { generation_id: id });
    if (states.includes(data.generation.state)) return data.generation;
    if (Date.now() - t0 > timeoutMs) throw new Error(`timeout waiting for ${id} → ${states}`);
    await sleep(300);
  }
}

await client.connect(transport);
console.log(`connected via ${useStdio ? 'stdio' : url} as "${clientName}" → server ${JSON.stringify(client.getServerVersion())}`);
const tools = (await client.listTools()).tools.map((t) => t.name);
console.log('tools:', tools.join(', '));
step(!tools.some((t) => /motion|prompt/i.test(t)), 'no tools for planned capabilities (O12)');

const caps = (await call('tramela_list_capabilities')).data.capabilities;
step(caps.find((c) => c.key === 'object_swap').status === 'available' && caps.filter((c) => c.status === 'planned').length === 2, 'capabilities: object_swap available, 2 planned (O12)');

const assets = (await call('tramela_list_assets')).data.assets;
const by = (k) => assets.find((a) => a.fixture_key === k);
const request = { source_asset_id: by('two-figures').id, mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: by('moss').id }, { figure: 'fig_b', action: 'preserve' }] };

const quote = (await call('tramela_quote_object_swap', request)).data.quote;
step(quote.estimate.is_mock && quote.estimate.label === 'MOCK ESTIMATE' && quote.status === 'open', `quote ${quote.id}: ${quote.estimate.total} ${quote.estimate.currency} (MOCK) (O1/O4)`);

const mismatch = await call('tramela_submit_generation', { quote_id: quote.id, request: { ...request, mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: by('ember').id }, { figure: 'fig_b', action: 'preserve' }] }, approved_total: quote.estimate.total });
step(mismatch.isError && mismatch.data.error.code === 'quote_mismatch', 'changed request rejected: quote_mismatch (O6)');
const wrongTotal = await call('tramela_submit_generation', { quote_id: quote.id, request, approved_total: '0.01' });
step(wrongTotal.isError && wrongTotal.data.error.code === 'estimate_mismatch', 'wrong approved total rejected: estimate_mismatch (O6)');

const key = `smoke-${Date.now()}`;
const sub = (await call('tramela_submit_generation', { quote_id: quote.id, request, approved_total: quote.estimate.total, idempotency_key: key })).data;
const dup = (await call('tramela_submit_generation', { quote_id: quote.id, request, approved_total: quote.estimate.total, idempotency_key: key })).data;
step(!sub.deduplicated && dup.deduplicated && dup.generation.id === sub.generation.id, `submitted ${sub.generation.id}; resubmit deduplicated (O7)`);
step(sub.generation.origin === 'mcp' && sub.generation.origin_client === clientName, `origin recorded: ${sub.generation.origin} / ${sub.generation.origin_client} (O11)`);

const ready = await waitFor(sub.generation.id, ['ready', 'failed']);
step(ready.state === 'ready', `generation reached ${ready.state} (O4)`);
const video = ready.outputs.find((o) => o.kind === 'output_video');
const art = await call('tramela_get_artifact', { asset_id: video.asset_id });
const res = art.raw.content.find((c) => c.type === 'resource').resource;
const sha = createHash('sha256').update(Buffer.from(res.blob, 'base64')).digest('hex');
step(sha === video.sha256 && res.mimeType === 'video/mp4', `artifact bytes retrieved as embedded resource, sha256 ${sha.slice(0, 12)}… matches (O4)`);

// Failure drill + retry (O8)
const fq = (await call('tramela_quote_object_swap', { source_asset_id: by('failure-drill').id, mappings: [{ figure: 'fig_a', action: 'replace', reference_asset_id: by('ember').id }] })).data.quote;
const fsub = (await call('tramela_submit_generation', { quote_id: fq.id, request: fq.request, approved_total: fq.estimate.total })).data;
const failed = await waitFor(fsub.generation.id, ['failed', 'ready']);
step(failed.state === 'failed' && failed.error?.code === 'mock_provider_unavailable', `failure drill ${failed.id} failed with ${failed.error?.code} (O8)`);
const retry = (await call('tramela_retry_generation', { generation_id: failed.id })).data;
const retry2 = (await call('tramela_retry_generation', { generation_id: failed.id })).data;
step(!retry.deduplicated && retry2.deduplicated, 'retry created attempt 2; second retry deduplicated (O8)');
const recovered = await waitFor(failed.id, ['ready', 'failed']);
step(recovered.state === 'ready' && recovered.attempts.length === 2, `failure drill recovered: ${recovered.state} after ${recovered.attempts.length} attempts (O8)`);

// Cross-surface (O5): anything submitted from the UI is visible here.
const all = (await call('tramela_list_generations', { limit: 50 })).data.generations;
const fromUi = all.filter((g) => g.origin === 'ui');
console.log(`INFO  list_generations: ${all.length} total, ${fromUi.length} from UI${fromUi[0] ? ` (latest ${fromUi[0].id}, ${fromUi[0].state})` : ''}`);
if (fromUi[0]?.state === 'ready') {
  const g = (await call('tramela_get_generation', { generation_id: fromUi[0].id })).data.generation;
  const v = g.outputs.find((o) => o.kind === 'output_video');
  const a = await call('tramela_get_artifact', { asset_id: v.asset_id });
  const b = a.raw.content.find((c) => c.type === 'resource').resource.blob;
  step(createHash('sha256').update(Buffer.from(b, 'base64')).digest('hex') === v.sha256, `UI-originated ${g.id} retrieved over MCP (O5)`);
}

await client.close();
console.log(failures ? `\n${failures} step(s) FAILED` : '\nMCP smoke: all steps passed');
process.exit(failures ? 1 : 0);
