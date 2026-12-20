import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { TramelaError } from '../../core/errors.js';
import { createMcpServer } from '../mcp/tools.js';

const PUBLIC_DIR = new URL('../../../public/', import.meta.url);
const FONT_DIR = new URL('../../../node_modules/@fontsource-variable/inter/files/', import.meta.url);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };
const MAX_BODY = 256 * 1024;
const MAX_MCP_BODY = 150 * 1024 * 1024; // base64 of a 100 MB upload via tramela_upload_asset
const MAX_UPLOAD = 100 * 1024 * 1024;
const hdr = (req, name) => { const v = req.headers[name]; if (v === undefined) return undefined; try { return decodeURIComponent(v); } catch { return v; } };

/** HTTP surface: static UI, the UI's private /api routes, and MCP at /mcp. */
export function createHttpServer(app, { log = console.log } = {}) {
  const { services, config } = app;
  const allowedHosts = new Set([`127.0.0.1:${config.port}`, `localhost:${config.port}`, ...(process.env.TRAMELA_ALLOWED_HOSTS || '').split(',').filter(Boolean)]);
  const mcpSessions = new Map(); // session id -> { transport, server }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    try {
      if (!allowedHosts.has(req.headers.host || '')) return sendJson(res, 403, { error: { code: 'forbidden_host', message: 'Host not allowed.' } });
      if (url.pathname === '/mcp') return await handleMcp(req, res);
      if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
      if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true });
      return await handleStatic(res, url);
    } catch (err) {
      if (err instanceof TramelaError) return sendJson(res, err.status, { error: err.toJSON() });
      const cid = randomBytes(4).toString('hex');
      log(`[http] internal_error ${cid}: ${err?.message}`);
      if (!res.headersSent) sendJson(res, 500, { error: { code: 'internal_error', message: `Internal error (ref ${cid}).` } });
    }
  });

  async function handleApi(req, res, url) {
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "api"
    const method = req.method;
    if (method !== 'GET' && method !== 'HEAD') {
      // CSRF guard (PRD D7): a custom header cannot be sent cross-site without a CORS preflight we never grant.
      if (req.headers['x-tramela-client'] !== 'ui') throw new TramelaError('forbidden', 'Missing X-Tramela-Client header.', { status: 403 });
    }
    const ctx = app.ctx('ui', null);
    if (method === 'POST' && parts[0] === 'assets' && parts.length === 1) {
      // Raw upload (PRD v0.3 V2). Metadata travels in URI-encoded headers.
      const bytes = await readRaw(req, MAX_UPLOAD + 1);
      let figures;
      if (req.headers['x-figures']) {
        try { figures = JSON.parse(hdr(req, 'x-figures')); } catch { throw new TramelaError('validation_failed', 'X-Figures must be JSON.', { status: 422, details: [{ field: 'figures', message: 'must be a JSON array' }] }); }
      }
      const asset = services.assets.upload(ctx, {
        kind: hdr(req, 'x-asset-kind'), bytes, label: hdr(req, 'x-asset-label'), filename: hdr(req, 'x-asset-filename'), figures,
        rights_attestation: req.headers['x-rights-attestation'] === 'yes',
      });
      return sendJson(res, 201, { asset });
    }
    const body = method === 'POST' ? await readJson(req) : undefined;

    if (method === 'GET' && parts[0] === 'workspace' && parts.length === 1) return sendJson(res, 200, { workspace: services.workspace.get(ctx) });
    if (parts[0] === 'assets') {
      if (method === 'GET' && parts.length === 1) return sendJson(res, 200, { assets: services.assets.list(ctx, { kind: url.searchParams.get('kind') || undefined }) });
      if (method === 'GET' && parts.length === 2) return sendJson(res, 200, { asset: services.assets.require(ctx, parts[1]) });
      if ((method === 'GET' || method === 'HEAD') && parts.length === 3 && (parts[2] === 'content' || parts[2] === 'poster')) {
        return streamAsset(req, res, ctx, parts[1], parts[2] === 'poster', url.searchParams.get('download') === '1');
      }
    }
    if (parts[0] === 'quotes') {
      if (method === 'POST' && parts.length === 1) return sendJson(res, 201, { quote: services.quotes.create(ctx, body?.request) });
      if (method === 'GET' && parts.length === 2) return sendJson(res, 200, { quote: services.quotes.get(ctx, parts[1]) });
    }
    if (parts[0] === 'generations') {
      if (method === 'GET' && parts.length === 1) {
        const q = url.searchParams;
        return sendJson(res, 200, { generations: services.generations.list(ctx, { origin: q.get('origin') || undefined, state: q.get('state') || undefined, limit: q.get('limit') || undefined }) });
      }
      if (method === 'POST' && parts.length === 1) {
        const r = services.generations.submit(ctx, body ?? {});
        return sendJson(res, r.deduplicated ? 200 : 201, r);
      }
      if (method === 'GET' && parts.length === 2) return sendJson(res, 200, { generation: services.generations.get(ctx, parts[1]) });
      if (method === 'POST' && parts.length === 3 && parts[2] === 'retry') return sendJson(res, 200, services.generations.retry(ctx, parts[1], { approved_total: body?.approved_total }));
    }
    throw new TramelaError('not_found', 'No such route.', { status: 404 });
  }

  function streamAsset(req, res, ctx, id, poster, download) {
    const loc = services.assets.locate(ctx, id, { poster });
    const size = app.objects.size(loc.key);
    const headers = { 'Content-Type': loc.media_type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=60' };
    if (!poster) headers['X-Content-SHA256'] = loc.asset.sha256;
    if (download) {
      const ext = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'application/json': 'json', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[loc.media_type] || 'bin';
      const name = loc.asset.generation_id ? `tramela-${loc.asset.generation_id}-${loc.asset.kind === 'output_manifest' ? 'manifest' : 'output'}.${ext}` : `tramela-${loc.asset.id}.${ext}`;
      headers['Content-Disposition'] = `attachment; filename="${name}"`;
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && !download) {
      let start = range[1] === '' ? size - Number(range[2]) : Number(range[1]);
      let end = range[1] !== '' && range[2] !== '' ? Number(range[2]) : size - 1;
      if (Number.isNaN(start) || start < 0 || start >= size || end < start) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        return res.end();
      }
      end = Math.min(end, size - 1);
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') return res.end();
      return app.objects.stream(loc.key, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': size });
    if (req.method === 'HEAD') return res.end();
    app.objects.stream(loc.key).pipe(res);
  }

  async function handleMcp(req, res) {
    const sid = req.headers['mcp-session-id'];
    if (req.method === 'POST') {
      const body = await readJson(req, MAX_MCP_BODY);
      let entry = sid ? mcpSessions.get(sid) : undefined;
      if (!entry) {
        if (sid || !isInitializeRequest(body)) {
          return sendJson(res, sid ? 404 : 400, { jsonrpc: '2.0', error: { code: -32000, message: sid ? 'Unknown MCP session.' : 'Send initialize first.' }, id: null });
        }
        const mcp = createMcpServer(app);
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => mcpSessions.set(id, { transport, server: mcp }),
        });
        transport.onclose = () => { if (transport.sessionId) mcpSessions.delete(transport.sessionId); };
        await mcp.connect(transport);
        entry = { transport, server: mcp };
      }
      return entry.transport.handleRequest(req, res, body);
    }
    if (req.method === 'GET' || req.method === 'DELETE') {
      const entry = sid && mcpSessions.get(sid);
      if (!entry) return sendJson(res, 404, { jsonrpc: '2.0', error: { code: -32000, message: 'Unknown MCP session.' }, id: null });
      return entry.transport.handleRequest(req, res);
    }
    res.writeHead(405, { Allow: 'GET, POST, DELETE' });
    res.end();
  }

  async function handleStatic(res, url) {
    let path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    let base = PUBLIC_DIR;
    if (path.startsWith('fonts/')) { base = FONT_DIR; path = path.slice('fonts/'.length); }
    if (!/^[A-Za-z0-9_.\-/]+$/.test(path) || path.includes('..')) throw new TramelaError('not_found', 'Not found.', { status: 404 });
    let data;
    try { data = await readFile(new URL(path, base)); } catch { throw new TramelaError('not_found', 'Not found.', { status: 404 }); }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(path)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      ...(path === 'index.html' ? { 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'" } : {}),
    });
    res.end(data);
  }

  return {
    server,
    listen() {
      return new Promise((resolve) => server.listen(config.port, config.host, () => resolve(server.address())));
    },
    async close() {
      for (const { transport } of mcpSessions.values()) await transport.close().catch(() => {});
      mcpSessions.clear();
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    },
  };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

async function readRaw(req, limit) {
  const declared = Number(req.headers['content-length']);
  if (declared > limit) { req.resume(); throw new TramelaError('payload_too_large', 'Request body too large.', { status: 413 }); }
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new TramelaError('payload_too_large', 'Request body too large.', { status: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readJson(req, limit = MAX_BODY) {
  const raw = await readRaw(req, limit);
  if (!raw.length) return undefined;
  const chunks = [raw];
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
    throw new TramelaError('invalid_json', 'Request body is not valid JSON.', { status: 400 });
  }
}
