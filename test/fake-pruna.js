// Fake Pruna P-API for tests and smokes (DATA-MODEL v0.3 §10). Listens on 127.0.0.1 only.
// Shapes follow docs.api.pruna.ai as read on 20 Dec 2026. Behaviour is chosen by markers in
// instruction_prompt: [fake:block] [fake:fail500] [fake:hang-create] [fake:lost-output] [fake:input400].
// A wrong apikey answers 401. hang-create drops the connection without answering, which the client
// sees exactly like a timeout: the job may or may not exist.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const OUTPUT = readFileSync(new URL('../fixtures/media/mock-output.mp4', import.meta.url));

export async function startFakePruna({ apiKey = 'fake-key', pollsUntilDone = 2 } = {}) {
  const files = new Map();
  const predictions = new Map();
  const requests = [];
  let base;

  const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const readBody = (req) => new Promise((resolve) => { const c = []; req.on('data', (d) => c.push(d)); req.on('end', () => resolve(Buffer.concat(c))); });

  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    const url = new URL(req.url, base);
    requests.push({ method: req.method, path: url.pathname, model: req.headers.model ?? null });
    if (req.headers.apikey !== apiKey) return send(res, 401, { error: 'Invalid API key' });

    if (req.method === 'POST' && url.pathname === '/v1/files') {
      const id = `file_${randomBytes(4).toString('hex')}`;
      files.set(id, body.length);
      return send(res, 201, { id, urls: { get: `${base}/v1/files/${id}` } });
    }
    if (req.method === 'POST' && url.pathname === '/v1/predictions') {
      let input;
      try { input = JSON.parse(body.toString()).input; } catch { return send(res, 400, { error: 'bad json' }); }
      const prompt = input?.instruction_prompt ?? '';
      const has = (m) => prompt.includes(`[fake:${m}]`);
      if (has('input400')) return send(res, 400, { error: 'video: duration out of range' });
      const known = (u) => typeof u === 'string' && files.has(u.split('/').pop());
      if (!known(input.video) || !Array.isArray(input.images) || !input.images.every(known)) return send(res, 400, { error: 'unknown file' });
      const id = `pred_${randomBytes(5).toString('hex')}`;
      predictions.set(id, { id, model: req.headers.model, input, polls: 0, markers: { block: has('block'), fail500: has('fail500'), lost: has('lost-output') } });
      if (has('hang-create')) { req.socket.destroy(); return; }
      return send(res, 201, { id, model: req.headers.model, get_url: `${base}/v1/predictions/status/${id}` });
    }
    const st = url.pathname.match(/^\/v1\/predictions\/status\/([\w-]+)$/);
    if (req.method === 'GET' && st) {
      const p = predictions.get(st[1]);
      if (!p) return send(res, 404, { error: 'not found' });
      p.polls += 1;
      if (p.polls <= pollsUntilDone) return send(res, 200, { id: p.id, status: p.polls === 1 ? 'starting' : 'processing' });
      if (p.markers.block) return send(res, 200, { id: p.id, status: 'failed', status_code: 422, error: 'blocked', moderation: { blocked: true, phase: 'input', categories: ['test_category'], can_disable: false } });
      if (p.markers.fail500) return send(res, 200, { id: p.id, status: 'failed', status_code: 500, error: 'internal error' });
      return send(res, 200, { id: p.id, status: 'succeeded', generation_url: `${base}/v1/predictions/delivery/${p.id}/output.mp4` });
    }
    const dl = url.pathname.match(/^\/v1\/predictions\/delivery\/([\w-]+)\/output\.mp4$/);
    if (req.method === 'GET' && dl) {
      const p = predictions.get(dl[1]);
      if (!p || p.markers.lost) return send(res, 404, { error: 'expired' });
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end(OUTPUT);
    }
    send(res, 404, { error: 'no route' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    baseUrl: base,
    apiKey,
    files,
    predictions,
    requests,
    outputBytes: OUTPUT,
    count: (method, path) => requests.filter((r) => r.method === method && r.path.startsWith(path)).length,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}
