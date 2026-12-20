-- v0.3: live provider (Pruna), uploads, spend ledger.
-- assets and attempts are rebuilt because SQLite cannot alter CHECK constraints.

CREATE TABLE assets_new (
  id               TEXT PRIMARY KEY,
  workspace_id     TEXT NOT NULL REFERENCES workspaces(id),
  kind             TEXT NOT NULL CHECK (kind IN ('source_video','reference_image','output_video','output_manifest')),
  label            TEXT NOT NULL,
  media_type       TEXT NOT NULL,
  byte_size        INTEGER NOT NULL CHECK (byte_size >= 0),
  sha256           TEXT NOT NULL CHECK (length(sha256) = 64),
  storage_key      TEXT NOT NULL UNIQUE,
  poster_key       TEXT,
  origin           TEXT NOT NULL CHECK (origin IN ('fixture','generation','upload')),
  rights           TEXT NOT NULL,
  fixture_key      TEXT,
  metadata_json    TEXT NOT NULL DEFAULT '{}',
  attestation_json TEXT,
  generation_id    TEXT REFERENCES generations(id),
  attempt_id       TEXT REFERENCES attempts(id),
  created_at       TEXT NOT NULL,
  UNIQUE (workspace_id, fixture_key),
  CHECK (origin <> 'upload' OR attestation_json IS NOT NULL)
);
INSERT INTO assets_new (id, workspace_id, kind, label, media_type, byte_size, sha256, storage_key, poster_key, origin, rights, fixture_key, metadata_json, generation_id, attempt_id, created_at)
  SELECT id, workspace_id, kind, label, media_type, byte_size, sha256, storage_key, poster_key, origin, rights, fixture_key, metadata_json, generation_id, attempt_id, created_at FROM assets;
DROP TABLE assets;
ALTER TABLE assets_new RENAME TO assets;
CREATE INDEX assets_ws_kind ON assets(workspace_id, kind, created_at);

CREATE TABLE attempts_new (
  id                    TEXT PRIMARY KEY,
  generation_id         TEXT NOT NULL REFERENCES generations(id),
  number                INTEGER NOT NULL CHECK (number >= 1),
  state                 TEXT NOT NULL CHECK (state IN ('queued','running','succeeded','failed')),
  engine                TEXT NOT NULL DEFAULT 'mock',
  provider              TEXT NOT NULL,
  provider_job_ref      TEXT,
  provider_phase        TEXT CHECK (provider_phase IS NULL OR provider_phase IN ('uploading','submitting','polling','downloading','done')),
  provider_status       TEXT,
  provider_files_json   TEXT,
  provider_submitted_at TEXT,
  provider_detail_json  TEXT NOT NULL DEFAULT '{}',
  estimated_cost_micros INTEGER NOT NULL DEFAULT 0,
  next_poll_at          TEXT,
  progress              INTEGER NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  not_before            TEXT NOT NULL,
  lease_owner           TEXT,
  lease_expires_at      TEXT,
  started_at            TEXT,
  finished_at           TEXT,
  error_code            TEXT,
  error_message         TEXT,
  created_at            TEXT NOT NULL,
  UNIQUE (generation_id, number)
);
INSERT INTO attempts_new (id, generation_id, number, state, provider, provider_job_ref, progress, not_before, lease_owner, lease_expires_at, started_at, finished_at, error_code, error_message, created_at)
  SELECT id, generation_id, number, state, provider, provider_job_ref, progress, not_before, lease_owner, lease_expires_at, started_at, finished_at, error_code, error_message, created_at FROM attempts;
DROP TABLE attempts;
ALTER TABLE attempts_new RENAME TO attempts;
CREATE INDEX attempts_claim ON attempts(state, not_before);

ALTER TABLE generations ADD COLUMN engine TEXT NOT NULL DEFAULT 'mock';
ALTER TABLE generations ADD COLUMN live INTEGER NOT NULL DEFAULT 0;
ALTER TABLE generations ADD COLUMN provider_model TEXT;
ALTER TABLE generations ADD COLUMN resolution TEXT;

CREATE TABLE spend_ledger (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id      TEXT NOT NULL,
  attempt_id        TEXT NOT NULL UNIQUE REFERENCES attempts(id),
  generation_id     TEXT NOT NULL,
  provider          TEXT NOT NULL,
  model             TEXT NOT NULL,
  resolution        TEXT NOT NULL,
  billable_seconds  INTEGER NOT NULL,
  unit_price_micros INTEGER NOT NULL,
  estimated_micros  INTEGER NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('committed','released','reconciled')),
  reconciled_micros INTEGER,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX spend_ws ON spend_ledger(workspace_id, status);
