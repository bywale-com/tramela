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
    ...overrides,
  };
  if (overrides.dataDir) cfg.dataDir = resolve(overrides.dataDir);
  return cfg;
}
