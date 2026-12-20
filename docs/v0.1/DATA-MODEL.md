# Tramela v0.1: Data model

**Packet:** v0.1 · Companion to [`PRD.md`](./PRD.md) and [`INTERACTION-DESIGN.md`](./INTERACTION-DESIGN.md)

## 1. Storage overview: metadata vs bytes

| Store | v0.1 implementation | Holds | Never holds |
| --- | --- | --- | --- |
| **Record store** | SQLite file `${TRAMELA_DATA_DIR}/tramela.sqlite` (WAL mode, `busy_timeout` 5 s, foreign keys on) | All metadata: workspaces, assets (descriptions, hashes, keys), quotes, generations, attempts, inputs, events. | Media bytes. |
| **Object store** | Directory `${TRAMELA_DATA_DIR}/objects/`. Keys map one-to-one to relative paths. | Media bytes only (videos, images, manifests, posters). | Business state. |

`TRAMELA_DATA_DIR` defaults to `./var` (git-ignored). An asset record points at bytes by `storage_key`. The bytes are verified by `sha256` and `byte_size` when written, and re-checked by tests. API and MCP responses never expose filesystem paths or storage keys. They expose asset IDs and content URLs or `tramela://assets/<id>` URIs.

Hosted equivalent (not built in v0.1): the record store becomes Postgres, and the object store becomes an S3-compatible bucket with the same key layout.

## 2. Tables

All timestamps are ISO-8601 UTC strings with milliseconds (`2026-12-20T18:04:05.123Z`). IDs are `<prefix>_<20 chars base32 random>`, except deterministic fixture asset IDs (§ 11). **Owner** means the service module that may write the table. Surfaces never write tables directly.

### `schema_migrations`

| Field | Type | Constraints |
| --- | --- | --- |
| `version` | INTEGER | PK |
| `name` | TEXT | NOT NULL |
| `applied_at` | TEXT | NOT NULL |

Owner: `store/db`.

### `workspaces`

| Field | Type | Constraints |
| --- | --- | --- |
| `id` | TEXT | PK, `ws_…` |
| `name` | TEXT | NOT NULL |
| `created_at` | TEXT | NOT NULL |

Owner: `services/workspace`. v0.1 seeds one row, `ws_local` (configurable via `TRAMELA_WORKSPACE_ID`).

### `assets`

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `id` | TEXT | PK, `ast_…` |
| `workspace_id` | TEXT | NOT NULL, FK → workspaces |
| `kind` | TEXT | NOT NULL, CHECK in (`source_video`, `reference_image`, `output_video`, `output_manifest`) |
| `label` | TEXT | NOT NULL |
| `media_type` | TEXT | NOT NULL (`video/mp4`, `image/png`, `application/json`) |
| `byte_size` | INTEGER | NOT NULL, ≥ 0 |
| `sha256` | TEXT | NOT NULL, 64 hex |
| `storage_key` | TEXT | NOT NULL, UNIQUE |
| `poster_key` | TEXT | nullable (still image for video thumbnails) |
| `origin` | TEXT | NOT NULL, CHECK in (`fixture`, `generation`) |
| `rights` | TEXT | NOT NULL. v0.1 values are `synthetic_fixture_cc0` and `mock_output_cc0` |
| `fixture_key` | TEXT | nullable. UNIQUE(`workspace_id`, `fixture_key`) |
| `metadata_json` | TEXT | NOT NULL, default `{}`. Sources: `{duration_s, width, height, figures:[{key,label,position}], mock_behavior?}` |
| `generation_id` | TEXT | nullable, FK → generations (outputs only) |
| `attempt_id` | TEXT | nullable, FK → attempts (outputs only) |
| `created_at` | TEXT | NOT NULL |

Owner: `services/assets` (fixtures, via seed) and `services/generations` (outputs, via the worker). Index: (`workspace_id`, `kind`, `created_at`).

### `quotes`

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `id` | TEXT | PK, `qt_…` |
| `workspace_id` | TEXT | NOT NULL, FK |
| `capability` | TEXT | NOT NULL, CHECK = `object_swap` (v0.1) |
| `request_json` | TEXT | NOT NULL, canonical normalized request |
| `request_hash` | TEXT | NOT NULL, `sha256(workspace_id + "\n" + capability + "\n" + canonical_json(request))` |
| `estimate_json` | TEXT | NOT NULL, **estimate snapshot** (§ 9) |
| `total_micros` | INTEGER | NOT NULL, ≥ 0 (estimate total × 10⁶, for exact comparison) |
| `provider` | TEXT | NOT NULL (`mock`) |
| `provider_model` | TEXT | NOT NULL (`mock-object-swap-v0`) |
| `origin` | TEXT | NOT NULL, CHECK in (`ui`, `mcp`) |
| `origin_client` | TEXT | nullable, ≤ 100 chars |
| `created_at` | TEXT | NOT NULL |
| `expires_at` | TEXT | NOT NULL (created + `TRAMELA_QUOTE_TTL_SECONDS`, default 900) |
| `consumed_at` | TEXT | nullable |
| `generation_id` | TEXT | nullable, UNIQUE. Set when consumed |

Owner: `services/quotes` (create), `services/generations` (consume). Quote status is **derived**: `consumed` if `generation_id` is set, else `expired` if `now ≥ expires_at`, else `open`.

### `generations`

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `id` | TEXT | PK, `gen_…` |
| `workspace_id` | TEXT | NOT NULL, FK |
| `capability` | TEXT | NOT NULL (`object_swap`) |
| `quote_id` | TEXT | NOT NULL, UNIQUE, FK → quotes (**one generation per approval**) |
| `request_json` | TEXT | NOT NULL (copied from the quote) |
| `request_hash` | TEXT | NOT NULL |
| `estimate_json` | TEXT | NOT NULL, **approved estimate snapshot** (copied from the quote at submit) |
| `approved_total_micros` | INTEGER | NOT NULL |
| `idempotency_key` | TEXT | nullable, ≤ 128 chars. UNIQUE(`workspace_id`, `idempotency_key`) |
| `state` | TEXT | NOT NULL, CHECK in (`queued`, `running`, `ready`, `failed`) |
| `progress` | INTEGER | NOT NULL, 0–100 |
| `origin` | TEXT | NOT NULL, CHECK in (`ui`, `mcp`) |
| `origin_client` | TEXT | nullable |
| `error_code` | TEXT | nullable |
| `error_message` | TEXT | nullable |
| `attempt_count` | INTEGER | NOT NULL, ≥ 1 |
| `created_at` / `updated_at` | TEXT | NOT NULL |
| `completed_at` | TEXT | nullable (set on `ready`) |

Owner: `services/generations`. Index: (`workspace_id`, `created_at` DESC), (`state`).

### `generation_inputs` (input lineage)

| Field | Type | Constraints |
| --- | --- | --- |
| `generation_id` | TEXT | FK → generations |
| `asset_id` | TEXT | FK → assets |
| `role` | TEXT | CHECK in (`source`, `reference`) |
| `figure` | TEXT | nullable (set for references) |
| | | PK (`generation_id`, `asset_id`, `role`, `figure`) |

Owner: `services/generations` (written once, at submit).

### `attempts`

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `id` | TEXT | PK, `att_…` |
| `generation_id` | TEXT | NOT NULL, FK |
| `number` | INTEGER | NOT NULL, ≥ 1. UNIQUE(`generation_id`, `number`) |
| `state` | TEXT | NOT NULL, CHECK in (`queued`, `running`, `succeeded`, `failed`) |
| `provider` | TEXT | NOT NULL |
| `provider_job_ref` | TEXT | nullable (the mock sets `mock-<attempt id>`) |
| `progress` | INTEGER | NOT NULL, 0–100 |
| `not_before` | TEXT | NOT NULL (the earliest time a worker may start it, i.e. the mock queue delay) |
| `lease_owner` | TEXT | nullable (worker ID) |
| `lease_expires_at` | TEXT | nullable |
| `started_at` / `finished_at` | TEXT | nullable |
| `error_code` / `error_message` | TEXT | nullable |
| `created_at` | TEXT | NOT NULL |

Owner: `worker` (state, progress, lease) and `services/generations` (create).

### `events` (append-only audit and activity)

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `id` | INTEGER | PK AUTOINCREMENT |
| `workspace_id` | TEXT | NOT NULL |
| `generation_id` | TEXT | nullable, FK |
| `quote_id` | TEXT | nullable |
| `type` | TEXT | NOT NULL (`quote.created`, `generation.submitted`, `generation.deduplicated`, `attempt.started`, `attempt.progress_resumed`, `attempt.failed`, `attempt.succeeded`, `generation.retried`, `worker.recovered_lease`) |
| `from_state` / `to_state` | TEXT | nullable |
| `surface` | TEXT | NOT NULL, CHECK in (`ui`, `mcp`, `worker`, `system`) |
| `client` | TEXT | nullable (MCP client name, or worker ID) |
| `detail_json` | TEXT | NOT NULL, default `{}`, redacted (§ 10) |
| `created_at` | TEXT | NOT NULL |

Owner: `services/events`. Rows are never updated or deleted. Progress ticks are **not** logged as events; only transitions are.

## 3. Object storage keys

| Object | Key (relative to `objects/`) |
| --- | --- |
| Fixture bytes | `ws/<workspace_id>/fixtures/<fixture_key>/<sha256>.<ext>` |
| Fixture poster | `ws/<workspace_id>/fixtures/<fixture_key>/poster-<sha256>.png` |
| Output video | `ws/<workspace_id>/generations/<generation_id>/attempt-<n>/output.mp4` |
| Output manifest | `ws/<workspace_id>/generations/<generation_id>/attempt-<n>/manifest.json` |

Writes go to `<key>.tmp-<random>`, are fsync'd, then renamed. Keys are built only from IDs and hashes generated by the server, never from user text, so path traversal isn't possible. The reader resolves the key and asserts it stays under `objects/`.

## 4. Lifecycle and retention

- **Fixtures:** seeded on every boot (idempotent by `fixture_key`). The source bytes are copied from `fixtures/media/` into the object store and verified against `fixtures/fixtures.json`.
- **Quotes:** live 15 min (configurable). Expired quotes are kept, as the record of what was offered. v0.1 has no purge.
- **Generations, attempts, events, outputs:** kept indefinitely in v0.1. There is no delete operation in v0.1.
- **Reset:** `npm run reset` deletes `${TRAMELA_DATA_DIR}` entirely (local development only).
- A real retention policy is open decision OD4 (PRD).

## 5. Access boundaries

- Every service function takes `ctx = { workspaceId, surface, client }`. Every query filters by `workspace_id`. A record in another workspace behaves exactly like a missing one (`not_found`). A service test covers this with a second workspace.
- v0.1 resolves `workspaceId` from config (single local workspace). Both surfaces use the same resolver, so UI and MCP see the same workspace.
- Surfaces cannot reach the database or object store directly. Only `services/*` and `worker` import `store/*`.
- The network boundary is a `127.0.0.1` bind. `/mcp` checks the Host header. `/api` writes require the `X-Tramela-Client: ui` header (PRD D7).

## 6. Migrations

- Numbered SQL files in `src/store/migrations/NNN_name.sql`, applied in order at startup inside a transaction, and recorded in `schema_migrations`. Already-applied versions are skipped. Migrations are forward-only, and a change ships as a new file.
- v0.1 ships `001_init.sql` (all tables above).

## 7. Lineage

```
fixture asset (source_video) ─┐
fixture asset (reference)  ───┼─ generation_inputs ─▶ generation ─▶ attempt #1 (failed)
fixture asset (reference)  ───┘          ▲                │       ─▶ attempt #2 (succeeded) ─▶ assets: output_video, output_manifest
                                         │                │                                   (generation_id, attempt_id set)
                                 quote (consumed, 1:1) ◀──┘
events: every transition, with surface + client
```

The output manifest records lineage in the bytes as well: `{ is_mock, notice, generation_id, attempt_number, request_hash, inputs:[{asset_id, role, figure, sha256}], provider, provider_model, template_sha256 }`. It deliberately has no wall-clock timestamp, so it is deterministic for the same generation and attempt.

## 8. State machines

**Generation**

```
            submit                worker claims           provider ok
  (quote) ─────────▶ queued ───────────────────▶ running ───────────────▶ ready
                       ▲                            │
                       │ retry (from failed only)   │ provider error
                       └─────────── failed ◀────────┘
```

**Attempt:** `queued → running → succeeded | failed`. Attempts are terminal once finished. A retry creates attempt *n+1*.

Every transition is a single SQL `UPDATE … WHERE id = ? AND state = <expected>`, run in a transaction with its event insert. If zero rows change, the transition lost a race and is not applied.

**Worker and lease rules**

- Claim: an attempt with `state='queued' AND not_before ≤ now`, or `state='running' AND lease_expires_at < now` (recovery). The lease is set to `now + 5 s`.
- Every tick (250 ms) the lease owner renews the lease, computes mock progress from `started_at`, and finishes when the run time has elapsed.
- After a restart, a running attempt with an expired lease is re-claimed (event `worker.recovered_lease`) and continues from its timestamps.

## 9. Estimate and approval snapshot

```json
{
  "is_mock": true,
  "label": "MOCK ESTIMATE",
  "currency": "MOCK-USD",
  "unit": "second",
  "unit_price": "0.05",
  "billable_seconds": 4,
  "total": "0.20",
  "provider": "mock",
  "provider_model": "mock-object-swap-v0",
  "disclaimer": "Mock estimate for testing. No charge. Not a price from any real provider."
}
```

The snapshot is stored on the quote and **copied** into the generation at submit, so later rate changes never rewrite an approval. `approved_total` from the client is parsed to micros and compared with `quotes.total_micros`.

## 10. Idempotency, duplicate safety and redaction

**Idempotency**

| Mechanism | Guarantees |
| --- | --- |
| `generations.quote_id UNIQUE` | One generation per quote, even across surfaces and processes. |
| Submit on a consumed quote | Returns the existing generation, `deduplicated: true`, and logs `generation.deduplicated`. |
| `UNIQUE(workspace_id, idempotency_key)` | The same key + same quote → the same generation. The same key + a different quote → `idempotency_conflict`. |
| Retry `UPDATE … WHERE state='failed'` | Concurrent retries create exactly one new attempt. The others get `deduplicated: true`. |
| `UNIQUE(generation_id, number)` on attempts | A backstop against double attempt creation. |
| Seeding by `fixture_key` | Re-running seed changes nothing. |

**Redaction**

- `origin_client` is trimmed to 100 characters and stripped of control characters.
- `detail_json` and `error_message` never include filesystem paths, storage keys, environment values or stack traces. Internal errors are logged server-side and surfaced as `internal_error` with a correlation ID.
- No secrets exist in v0.1. Nothing that looks like a credential is accepted or stored.
- Logs print IDs and codes, not request bodies.

## 11. Test fixtures

Generated by `fixtures/generate.sh` (ffmpeg `lavfi` synthetic sources: colour fields and geometric shapes) and committed under `fixtures/media/`. Described in `fixtures/fixtures.json` with their SHA-256. **All fixtures are synthetic, contain no people or third-party material, and are dedicated to the public domain (CC0).**

| `fixture_key` | Deterministic asset ID (in `ws_local`) | Kind | File | Metadata |
| --- | --- | --- | --- | --- |
| `two-figures` | `ast_fx_` + 12 hex chars of sha256(`ws_local:two-figures`) | `source_video` | `two-figures.mp4` (4 s, 640×360) + poster | figures: `fig_a` "Figure A · left", `fig_b` "Figure B · right" |
| `failure-drill` | as above | `source_video` | `failure-drill.mp4` (4 s) + poster | figures: `fig_a`. `mock_behavior: "fail_first_attempt"` |
| `ember` | as above | `reference_image` | `ref-ember.png` | synthetic glyph |
| `moss` | as above | `reference_image` | `ref-moss.png` | synthetic glyph |
| `mock-output-template` | — (not a library asset) | provider template | `mock-output.mp4` | burned-in "MOCK OUTPUT" label |

Example records after one successful UI run and one MCP run of the failure drill:

```
generations
 id        quote_id  state  origin  origin_client      attempt_count
 gen_A…    qt_1…     ready  ui      null               1
 gen_B…    qt_2…     ready  mcp     tramela-smoke      2

attempts
 gen_B… #1 failed     mock_provider_unavailable
 gen_B… #2 succeeded

assets (outputs)
 ast_…  output_video     generation_id=gen_A…  attempt_id=att_…  sha256=<template sha>
 ast_…  output_manifest  generation_id=gen_A…  …
```

Tests use a temporary `TRAMELA_DATA_DIR` per run, an injected clock for expiry, and shortened mock timings (`TRAMELA_MOCK_QUEUE_MS`, `TRAMELA_MOCK_RUN_MS`).
