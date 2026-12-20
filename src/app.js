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

export const CAPABILITIES = [
  { key: 'object_swap', label: 'Object Swap', status: 'available', provider: 'mock', note: 'Character replacement only. Mock provider in v0.1; outputs are not real swaps.' },
  { key: 'motion_transfer', label: 'Motion Transfer', status: 'planned', note: 'Not in v0.1.' },
  { key: 'prompt_to_video', label: 'Prompt-to-Video', status: 'planned', note: 'Not in v0.1.' },
];

/** Composition root shared by the HTTP server, the stdio MCP server and tests. */
export function createApp(overrides = {}, { clock = systemClock(), log = () => {}, workerLabel = 'worker' } = {}) {
  const config = loadConfig(overrides);
  const db = openDb(config.dataDir, { now: clock.now });
  const objects = createObjectStore(config.dataDir);
  const events = createEvents({ db, clock });
  const assets = createAssets({ db, objects, clock });
  assets.seed(config.workspaceId, config.workspaceName);
  const quotes = createQuotes({ db, clock, config, assets, events });
  const generations = createGenerations({ db, clock, config, assets, quotes, events });
  const provider = createMockProvider({ runMs: config.mockRunMs });
  const worker = createWorker({ db, objects, clock, config, provider, assets, events, label: workerLabel, log });

  const services = {
    workspace: {
      get: (ctx) => ({
        ...db.prepare('SELECT id, name, created_at FROM workspaces WHERE id = ?').get(ctx.workspaceId),
        provider: { name: 'mock', live_inference: false },
        capabilities: CAPABILITIES,
      }),
      capabilities: () => CAPABILITIES,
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
    close() {
      worker.stop();
      db.close();
    },
  };
}
