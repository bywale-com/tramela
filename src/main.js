// Tramela: one process serving the UI, the UI's /api routes, MCP at /mcp, and a worker.
import { createApp } from './app.js';
import { createHttpServer } from './surfaces/http/server.js';

const log = (m) => console.log(`[tramela] ${m}`);
const app = createApp({}, { log, workerLabel: 'server-worker' });
const http = createHttpServer(app, { log });
await http.listen();
app.worker.start();
const base = `http://${app.config.host === '127.0.0.1' ? '127.0.0.1' : app.config.host}:${app.config.port}`;
log(`UI   ${base}/`);
log(`MCP  ${base}/mcp  (Streamable HTTP)`);
log(`data ${app.config.dataDir}`);
const live = app.services.workspace.live(app.ctx('system'));
log(app.config.liveConfigured
  ? `LIVE Pruna enabled · budget $${live.budget_usd} · committed $${live.committed_usd}` +
    `${app.config.liveEngines.length ? ` · engines ${app.config.liveEngines.join(',')}` : ''}${app.config.liveMaxPredictions ? ` · max predictions ${app.config.liveMaxPredictions}` : ''}`
  : 'engines: MOCK only (live not configured)');

let stopping = false;
async function shutdown(sig) {
  if (stopping) return;
  stopping = true;
  log(`${sig} received, stopping`);
  app.worker.stop();
  await http.close();
  await app.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
