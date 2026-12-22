import { loadConfig } from './core/config.js';
import { systemClock } from './core/clock.js';
import { openDb } from './store/db.js';
import { createObjectStore } from './store/objects.js';
import { createEvents } from './services/events.js';
import { createAssets } from './services/assets.js';
import { createQuotes } from './services/quotes.js';
import { createGenerations } from './services/generations.js';
import { makeCtx } from './services/context.js';
import { createMockProvider } from './providers/mock.js';
import { createWorker } from './worker.js';
import { createSpend } from './services/spend.js';
import { createPrunaClient } from './providers/pruna.js';
import { ENGINES, engineView } from './engines/catalogue.js';

export const CAPABILITIES = [
  { key: 'object_swap', label: 'Object Swap', status: 'available', engines: Object.keys(ENGINES), note: 'Character replacement only. Mock engine is free and not a real swap; Pruna engines are live and cost real money.' },
  { key: 'motion_transfer', label: 'Motion Transfer', status: 'planned', note: 'Not in v0.3.' },
  { key: 'prompt_to_video', label: 'Prompt-to-Video', status: 'planned', note: 'Not in v0.3.' },
];

/** Composition root shared by the HTTP server, the stdio MCP server and tests. */
export function createApp(overrides = {}, { clock = systemClock(), log = () => {}, workerLabel = 'worker', fetchImpl } = {}) {
  const config = loadConfig(overrides);
  const db = openDb(config.dataDir, { now: clock.now });
  const objects = createObjectStore(config.dataDir);
  const events = createEvents({ db, clock });
  const assets = createAssets({ db, objects, clock });
  assets.seed(config.workspaceId, config.workspaceName);
  const spend = createSpend({ db, clock, config });
  const quotes = createQuotes({ db, clock, config, assets, events, spend });
  const generations = createGenerations({ db, clock, config, assets, quotes, events, spend });
  const provider = createMockProvider({ runMs: config.mockRunMs });
  // The Pruna client exists only when live is configured, so an unconfigured process cannot reach Pruna at all.
  const pruna = config.liveConfigured ? createPrunaClient({ baseUrl: config.prunaBaseUrl, apiKey: config.prunaApiKey, fetchImpl }) : null;
  const worker = createWorker({ db, objects, clock, config, provider, pruna, spend, assets, events, label: workerLabel, log });
  const engines = () => Object.values(ENGINES).map((e) => engineView(e, config));

  const services = {
    workspace: {
      get: (ctx) => ({
        ...db.prepare('SELECT id, name, created_at FROM workspaces WHERE id = ?').get(ctx.workspaceId),
        provider: { name: config.liveConfigured ? 'mock + pruna' : 'mock', live_inference: config.liveConfigured },
        capabilities: CAPABILITIES,
        engines: engines(),
        live: spend.view(ctx.workspaceId),
      }),
      capabilities: () => CAPABILITIES,
      engines,
      live: (ctx) => spend.view(ctx.workspaceId),
    },
    assets,
    quotes,
    generations,
  };

  return {
    config,
    db,
    objects,
    services,
    worker,
    clock,
    ctx: (surface, client) => makeCtx(config.workspaceId, surface, client),
    spend,
    async close() {
      await worker.stop();
      db.close();
    },
  };
}
