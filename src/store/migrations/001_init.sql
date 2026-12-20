CREATE TABLE workspaces (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE quotes (
  id             TEXT PRIMARY KEY,
  workspace_id   TEXT NOT NULL REFERENCES workspaces(id),
  capability     TEXT NOT NULL CHECK (capability = 'object_swap'),
  request_json   TEXT NOT NULL,
  request_hash   TEXT NOT NULL,
  estimate_json  TEXT NOT NULL,
  total_micros   INTEGER NOT NULL CHECK (total_micros >= 0),
  provider       TEXT NOT NULL,
  provider_model TEXT NOT NULL,
  origin         TEXT NOT NULL CHECK (origin IN ('ui','mcp')),
  origin_client  TEXT,
  created_at     TEXT NOT NULL,
  expires_at     TEXT NOT NULL,
  consumed_at    TEXT,
  generation_id  TEXT UNIQUE
);
CREATE INDEX quotes_ws ON quotes(workspace_id, created_at);

CREATE TABLE generations (
  id                    TEXT PRIMARY KEY,
  workspace_id          TEXT NOT NULL REFERENCES workspaces(id),
  capability            TEXT NOT NULL CHECK (capability = 'object_swap'),
  quote_id              TEXT NOT NULL UNIQUE REFERENCES quotes(id),
  request_json          TEXT NOT NULL,
  request_hash          TEXT NOT NULL,
  estimate_json         TEXT NOT NULL,
  approved_total_micros INTEGER NOT NULL,
  idempotency_key       TEXT,
  state                 TEXT NOT NULL CHECK (state IN ('queued','running','ready','failed')),
  progress              INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  origin                TEXT NOT NULL CHECK (origin IN ('ui','mcp')),
  origin_client         TEXT,
  error_code            TEXT,
  error_message         TEXT,
  attempt_count         INTEGER NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL,
  completed_at          TEXT,
  UNIQUE (workspace_id, idempotency_key)
);
CREATE INDEX generations_ws ON generations(workspace_id, created_at DESC);
CREATE INDEX generations_state ON generations(state);

CREATE TABLE attempts (
  id               TEXT PRIMARY KEY,
  generation_id    TEXT NOT NULL REFERENCES generations(id),
  number           INTEGER NOT NULL CHECK (number >= 1),
  state            TEXT NOT NULL CHECK (state IN ('queued','running','succeeded','failed')),
  provider         TEXT NOT NULL,
  provider_job_ref TEXT,
  progress         INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  not_before       TEXT NOT NULL,
  lease_owner      TEXT,
  lease_expires_at TEXT,
  started_at       TEXT,
  finished_at      TEXT,
  error_code       TEXT,
  error_message    TEXT,
  created_at       TEXT NOT NULL,
  UNIQUE (generation_id, number)
);
CREATE INDEX attempts_claim ON attempts(state, not_before);

CREATE TABLE assets (
  id            TEXT PRIMARY KEY,
  workspace_id  TEXT NOT NULL REFERENCES workspaces(id),
  kind          TEXT NOT NULL CHECK (kind IN ('source_video','reference_image','output_video','output_manifest')),
  label         TEXT NOT NULL,
  media_type    TEXT NOT NULL,
  byte_size     INTEGER NOT NULL CHECK (byte_size >= 0),
  sha256        TEXT NOT NULL CHECK (length(sha256) = 64),
  storage_key   TEXT NOT NULL UNIQUE,
  poster_key    TEXT,
  origin        TEXT NOT NULL CHECK (origin IN ('fixture','generation')),
  rights        TEXT NOT NULL,
  fixture_key   TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  generation_id TEXT REFERENCES generations(id),
  attempt_id    TEXT REFERENCES attempts(id),
  created_at    TEXT NOT NULL,
  UNIQUE (workspace_id, fixture_key)
);
CREATE INDEX assets_ws_kind ON assets(workspace_id, kind, created_at);

CREATE TABLE generation_inputs (
  generation_id TEXT NOT NULL REFERENCES generations(id),
  asset_id      TEXT NOT NULL REFERENCES assets(id),
  role          TEXT NOT NULL CHECK (role IN ('source','reference')),
  figure        TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (generation_id, asset_id, role, figure)
);

CREATE TABLE events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id  TEXT NOT NULL,
  generation_id TEXT REFERENCES generations(id),
  quote_id      TEXT,
  type          TEXT NOT NULL,
  from_state    TEXT,
  to_state      TEXT,
  surface       TEXT NOT NULL CHECK (surface IN ('ui','mcp','worker','system')),
  client        TEXT,
  detail_json   TEXT NOT NULL DEFAULT '{}',
  created_at    TEXT NOT NULL
);
CREATE INDEX events_gen ON events(generation_id, id);
