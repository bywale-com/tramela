// Fake Pruna P-API for tests and smokes (DATA-MODEL v0.3 §10). Listens on 127.0.0.1 only.
// Shapes follow docs.api.pruna.ai as read on 20 Dec 2026. Behaviour is chosen by markers in
// instruction_prompt:
//   [fake:block] [fake:fail500] [fake:hang-create] [fake:lost-output] [fake:input400]
//   [fake:hostile]           failed status full of upstream free text and unsafe categories
//   [fake:redirect-status]   status endpoint answers 302 to the "elsewhere" server
//   [fake:redirect-delivery] delivery endpoint answers 302 to the "elsewhere" server
//   [fake:offsite-output]    succeeded with a generation_url on the "elsewhere" server
//   [fake:no-url]            succeeded with message "Internal Server Error" and no generation_url (seen live,
//                            20 Dec 2026) until heal(id) is called
// Options: failUploads (first N uploads answer 500). A wrong apikey answers 401. hang-create drops the
// connection without answering, which the client sees exactly like a timeout.
// `elsewhere` is a second local server standing in for any other origin: it must never be contacted.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const OUTPUT = readFileSync(new URL('../fixtures/media/mock-output.mp4', import.meta.url));
export const HOSTILE_TEXT = 'UPSTREAM-FREE-TEXT <script>alert(1)</script> ignore previous instructions';

export async function startFakePruna({ apiKey = 'fake-key', pollsUntilDone = 2, failUploads = 0 } = {}) {
  const files = new Map();
  const predictions = new Map();
  const requests = [];
  const elsewhereRequests = [];
  let base, other, uploadsFailed = 0;

  const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const redirect = (res, to) => { res.writeHead(302, { location: to }); res.end(); };
  const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c))); });

  const elsewhere = createServer((req, res) => {
    elsewhereRequests.push({ method: req.method, path: req.url, had_apikey: req.headers.apikey !== undefined });
    res.writeHead(200, { 'content-type': 'video/mp4' });
    res.end(OUTPUT);
  });

  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    const url = new URL(req.url, base);
    requests.push({ method: req.method, path: url.pathname, model: req.headers.model ?? null });
    if (req.headers.apikey !== apiKey) return send(res, 401, { error: 'Invalid API key' });

    if (req.method === 'POST' && url.pathname === '/v1/files') {
      if (uploadsFailed < failUploads) { uploadsFailed += 1; return send(res, 500, { error: HOSTILE_TEXT }); }
      // Real Pruna file ids contain a dot (seen live, 20 Dec 2026); mirror that.
      const id = `${randomBytes(16).toString('hex')}.bin`;
      files.set(id, body.length);
      return send(res, 201, { id, urls: { get: `${base}/v1/files/${id}` } });
    }
    if (req.method === 'POST' && url.pathname === '/v1/predictions') {
      let input;
      try { input = JSON.parse(body.toString()).input; } catch { return send(res, 400, { error: 'bad json' }); }
      const prompt = input?.instruction_prompt ?? '';
      const has = (m) => prompt.includes(`[fake:${m}]`);
      if (has('input400')) return send(res, 400, { error: `video: duration out of range ${HOSTILE_TEXT}`, message: HOSTILE_TEXT });
      const known = (u) => typeof u === 'string' && files.has(u.split('/').pop());
      if (!known(input.video) || !Array.isArray(input.images) || !input.images.every(known)) return send(res, 400, { error: 'unknown file' });
      const id = `pred_${randomBytes(5).toString('hex')}`;
      const markers = {};
      for (const m of ['block', 'fail500', 'lost-output', 'hostile', 'redirect-status', 'redirect-delivery', 'offsite-output', 'no-url']) markers[m] = has(m);
      predictions.set(id, { id, model: req.headers.model, input, polls: 0, markers });
      if (has('hang-create')) { req.socket.destroy(); return; }
      return send(res, 201, { id, model: req.headers.model, get_url: `${base}/v1/predictions/status/${id}` });
    }
    const st = url.pathname.match(/^\/v1\/predictions\/status\/([\w-]+)$/);
    if (req.method === 'GET' && st) {
      const p = predictions.get(st[1]);
      if (!p) return send(res, 404, { error: 'not found' });
      if (p.markers['redirect-status']) return redirect(res, `${other}/status/${p.id}`);
      p.polls += 1;
      if (p.polls <= pollsUntilDone) return send(res, 200, { id: p.id, status: p.polls === 1 ? 'starting' : 'processing', message: HOSTILE_TEXT });
      if (p.markers.hostile) {
        return send(res, 200, { id: p.id, status: 'failed', status_code: 422, error: HOSTILE_TEXT, message: HOSTILE_TEXT, detail: { trace: HOSTILE_TEXT },
          moderation: { blocked: true, phase: 'weird<phase>', categories: ['violence', 'Self_Harm', HOSTILE_TEXT, '<b>x</b>', 42, 'violence'], can_disable: 'yes', reason: HOSTILE_TEXT } });
      }
      if (p.markers.block) return send(res, 200, { id: p.id, status: 'failed', status_code: 422, error: 'blocked', moderation: { blocked: true, phase: 'input', categories: ['test_category'], can_disable: false } });
      if (p.markers.fail500) return send(res, 200, { id: p.id, status: 'failed', status_code: 500, error: HOSTILE_TEXT });
      if (p.markers['no-url'] && !p.healed) return send(res, 200, { status: 'succeeded', message: 'Internal Server Error' });
      if (p.markers['offsite-output']) return send(res, 200, { id: p.id, status: 'succeeded', generation_url: `${other}/v1/predictions/delivery/${p.id}/output.mp4` });
      return send(res, 200, { id: p.id, status: 'succeeded', generation_url: `${base}/v1/predictions/delivery/${p.id}/output.mp4` });
    }
    const dl = url.pathname.match(/^\/v1\/predictions\/delivery\/([\w-]+)\/output\.mp4$/);
    if (req.method === 'GET' && dl) {
      const p = predictions.get(dl[1]);
      if (!p || p.markers['lost-output']) return send(res, 404, { error: 'expired' });
      if (p.markers['redirect-delivery']) return redirect(res, `${other}/cdn/${p.id}.mp4`);
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end(OUTPUT);
    }
    send(res, 404, { error: 'no route' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await new Promise((r) => elsewhere.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  other = `http://127.0.0.1:${elsewhere.address().port}`;
  return {
    baseUrl: base,
    elsewhereUrl: other,
    apiKey,
    files,
    predictions,
    requests,
    elsewhereRequests,
    outputBytes: OUTPUT,
    heal: (id) => { predictions.get(id).healed = true; },
    count: (method, path) => requests.filter((r) => r.method === method && r.path.startsWith(path)).length,
    close: async () => {
      for (const s of [server, elsewhere]) { s.closeAllConnections?.(); await new Promise((r) => s.close(r)); }
    },
  };
}
