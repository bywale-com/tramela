import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Default data dir is <repo>/var regardless of the caller's cwd (MCP clients launch stdio servers from anywhere).
const DEFAULT_DATA_DIR = fileURLToPath(new URL('../../var', import.meta.url));

const int = (v, d) => (v === undefined || v === '' ? d : Number.parseInt(v, 10));

/** Runtime configuration. Everything is overridable for tests via `overrides`. */
export function loadConfig(overrides = {}, env = process.env) {
  const cfg = {
    dataDir: resolve(env.TRAMELA_DATA_DIR || DEFAULT_DATA_DIR),
    host: env.TRAMELA_HOST || '127.0.0.1',
    port: int(env.TRAMELA_PORT, 4317),
    workspaceId: env.TRAMELA_WORKSPACE_ID || 'ws_local',
    workspaceName: env.TRAMELA_WORKSPACE_NAME || 'Local workspace',
    quoteTtlSeconds: int(env.TRAMELA_QUOTE_TTL_SECONDS, 900),
    mockQueueMs: int(env.TRAMELA_MOCK_QUEUE_MS, 1500),
    mockRunMs: int(env.TRAMELA_MOCK_RUN_MS, 4000),
    workerTickMs: int(env.TRAMELA_WORKER_TICK_MS, 250),
    leaseMs: int(env.TRAMELA_LEASE_MS, 5000),
    // v0.3 live provider. Key and budget come from the environment only (PRD v0.3 §4).
    prunaApiKey: env.PRUNA_API_KEY || '',
    liveBudgetUsd: Number.parseFloat(env.TRAMELA_LIVE_BUDGET_USD || '0') || 0,
    // Comma list; empty = every Pruna engine. Max predictions 0 = no cap (PRD v0.3 E11).
    liveEngines: (env.TRAMELA_LIVE_ENGINES || '').split(',').map((x) => x.trim()).filter(Boolean),
    liveMaxPredictions: int(env.TRAMELA_LIVE_MAX_PREDICTIONS, 0),
    prunaBaseUrl: (env.TRAMELA_PRUNA_BASE_URL || 'https://api.pruna.ai').replace(/\/+$/, ''),
    prunaPollMs: int(env.TRAMELA_PRUNA_POLL_MS, 3000),
    prunaTimeoutMin: int(env.TRAMELA_PRUNA_TIMEOUT_MIN, 30),
    prunaDownloadWindowMs: int(env.TRAMELA_PRUNA_DOWNLOAD_WINDOW_MS, 10 * 60 * 1000),
    ...overrides,
  };
  if (overrides.dataDir) cfg.dataDir = resolve(overrides.dataDir);
  cfg.liveConfigured = Boolean(cfg.prunaApiKey) && cfg.liveBudgetUsd > 0;
  // Entries are "engine" or "engine@resolution" (e.g. pruna:p-video-replace@720p).
  const allow = cfg.liveEngines.map((x) => { const [id, res] = x.split('@'); return { id, res: res || null }; });
  cfg.liveEngineEnabled = (id) => cfg.liveConfigured && (allow.length === 0 || allow.some((a) => a.id === id));
  cfg.liveResolutionEnabled = (id, res) => cfg.liveEngineEnabled(id) && (allow.length === 0 || allow.some((a) => a.id === id && (!a.res || a.res === res)));
  return cfg;
}
