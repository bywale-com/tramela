# Tramela v0.3: Data model (changes from v0.1)

**Packet:** v0.3 · Base: [v0.1 data model](../v0.1/DATA-MODEL.md). Unchanged sections still apply. This document lists the additions, migration `002_live_provider.sql`, and the new lifecycle and privacy rules.

## 1. Metadata vs bytes (additions)

| Store | New contents |
| --- | --- |
| Record store (SQLite) | Upload metadata (attestation, declared figures, parsed duration), engine and provider fields on generations and attempts, spend ledger rows. |
| Object store (local files) | Uploaded source clips and reference images. Live outputs downloaded from Pruna. |
| **Pruna (external)** | Copies of the inputs sent for a live run, plus the generated output, until Pruna deletes them: uploads, outputs and logs within 1 h; inference copies within 7 d; moderation copies within up to 30 d (Pruna Terms § 6.5). Tramela stores **no** Pruna file or delivery URLs. It stores only Pruna's file IDs and prediction IDs. |

## 2. Migration `002_live_provider.sql`

SQLite can't alter CHECK constraints, so `assets` and `attempts` are rebuilt (create new → copy → drop → rename) inside the migration transaction. Existing v0.1 rows keep their values. New columns default so that v0.1 rows read as mock.

### `assets` (rebuilt)

| Field | Change |
| --- | --- |
| `origin` | CHECK now in (`fixture`, `generation`, **`upload`**) |
| `rights` | Adds the value `user_attested` |
| `attestation_json` | **New**, nullable. `{ text, surface, client, at }`, required when origin = `upload` |
| `metadata_json` | Uploaded sources: `{ duration_s, width, height, figures:[{key,label,position}], container }`. `duration_s` comes from the file's `mvhd` box, never from the client. |

### `attempts` (rebuilt)

| Field | Change |
| --- | --- |
| `state` | Unchanged values: queued / running / succeeded / failed |
| `engine` | **New**. `mock` / `pruna:p-video-replace` / `pruna:p-video-2-pro-replace`. Default `mock` |
| `provider_phase` | **New**, nullable. `uploading` / `submitting` / `polling` / `downloading` / `done` |
| `provider_status` | **New**, nullable. Pruna's last reported status (`starting`, `processing`, `succeeded`, `failed`, `canceled`) |
| `provider_job_ref` | Now holds the **Pruna prediction ID** for live attempts |
| `provider_files_json` | **New**, nullable. `[{asset_id, role, pruna_file_id}]`. IDs only, no URLs |
| `provider_submitted_at` | **New**, nullable. Set immediately **before** the create call is sent |
| `provider_detail_json` | **New**, default `{}`. Moderation object, `status_code`, timings. Redacted (§ 9) |
| `estimated_cost_micros` | **New**, default 0. USD micros for live attempts, 0 for mock |
| `next_poll_at` | **New**, nullable. The next allowed status poll |

### `generations` (columns added)

| Field | Change |
| --- | --- |
| `engine` | **New**, NOT NULL default `mock` |
| `live` | **New**, INTEGER 0/1, default 0 |
| `provider_model`, `resolution` | **New**, nullable |

### `spend_ledger` (new)

| Field | Type | Constraints / notes |
| --- | --- | --- |
| `id` | INTEGER | PK AUTOINCREMENT |
| `workspace_id` | TEXT | NOT NULL |
| `attempt_id` | TEXT | NOT NULL, UNIQUE, FK → attempts |
| `generation_id` | TEXT | NOT NULL |
| `provider` / `model` / `resolution` | TEXT | NOT NULL |
| `billable_seconds` | INTEGER | NOT NULL |
| `unit_price_micros` / `estimated_micros` | INTEGER | NOT NULL |
| `status` | TEXT | CHECK in (`committed`, `released`, `reconciled`) |
| `reconciled_micros` | INTEGER | nullable (entered by a person from the Pruna dashboard; not in v0.3 UI) |
| `created_at` / `updated_at` | TEXT | NOT NULL |

Owner: `services/spend`.
- A row is inserted (`committed`) in the same transaction that sets `provider_phase = 'submitting'`, i.e. **before** the HTTP create call.
- If the create call gets a definitive rejection before any prediction exists (a 4xx validation error at create, or 401/403), the row is set to `released`.
- Every other outcome stays `committed`, failures included (PRD E6).
- **Committed spend** = the sum of `estimated_micros` where status ≠ `released`.

The budget, engine allowlist and prediction cap are configuration (`TRAMELA_LIVE_BUDGET_USD`, `TRAMELA_LIVE_ENGINES`, `TRAMELA_LIVE_MAX_PREDICTIONS`) and are not stored. **Attempt allowance and money are separate** (QA rework, PR #2):
- **Committed money** is the sum of `estimated_micros` over rows that are not `released`. A definitive rejection (Pruna certainly did not run the job) releases it.
- **Requests sent** (`predictions_sent`) is the count of **all** ledger rows, `released` included. A row is written in the same transaction that marks the attempt `submitting`, just before the create request, so every attempt that reached the create step uses the allowance for good. An upload failure happens before that transaction and writes no row, so it uses neither money nor allowance.

## 3. Object storage keys (additions)

| Object | Key |
| --- | --- |
| Uploaded file | `ws/<ws>/uploads/<asset_id>/<sha256>.<ext>` |
| Live output video | `ws/<ws>/generations/<gen>/attempt-<n>/output.mp4` (same as mock) |
| Live manifest | `ws/<ws>/generations/<gen>/attempt-<n>/manifest.json` (same as mock) |

The extension comes from the validated media type, never from the client's file name. Uploads are written with the same tmp-then-fsync-then-rename rule as v0.1.

## 4. Lifecycle and retention

- **Uploads:** kept until `npm run reset`. There's no delete in v0.3 (OD4 still open).
- **Live outputs:** downloaded as soon as Pruna reports `succeeded`. Download retries every 5 s for up to 10 min, then `provider_output_lost`.
- **Pruna-side copies:** deleted by Pruna under its Terms § 6.5. Tramela keeps no references that could fetch them.
- **Spend ledger:** append-mostly. Rows are never deleted.

## 5. Access boundaries (additions)

- Uploads are workspace-scoped like every other asset. An upload can only be used in its own workspace.
- `PRUNA_API_KEY` is read only by `providers/pruna`. It is never passed to services, stored, logged or returned.
- The Pruna base URL is fixed by configuration. Tramela never fetches URLs supplied by clients (no SSRF surface). Inputs reach Pruna only through Tramela's own uploads.
- Upload size limits: `/api/assets` up to 100 MB (video) / 20 MB (image); `/mcp` JSON bodies up to 150 MB (base64 overhead).

## 6. Lineage (live)

```
upload/fixture assets ─ generation_inputs ─▶ generation (engine, live) ─▶ attempt n
                                                                          ├─ provider_files_json: [pruna_file_id per input]
                                                                          ├─ provider_job_ref: pruna prediction id
                                                                          ├─ spend_ledger row (estimated cost)
                                                                          └─▶ output_video + output_manifest assets
```

Live manifest:

```json
{
  "is_mock": false,
  "ai_generated": true,
  "notice": "AI-generated with Pruna p-video-2-pro-replace.",
  "generation_id": "gen_…",
  "attempt_number": 1,
  "request_hash": "…",
  "inputs": [{ "asset_id": "…", "role": "source", "figure": null, "sha256": "…" }],
  "provider": "pruna",
  "provider_model": "p-video-2-pro-replace",
  "resolution": "768p",
  "prediction_id": "…",
  "instruction_prompt": "…",
  "estimated_cost_usd": "0.90",
  "timings": { "submitted_at": "…", "succeeded_at": "…", "downloaded_at": "…" }
}
```

## 7. Idempotency and double-charge safety (additions)

| Risk | Guard |
| --- | --- |
| Two workers drive the same attempt | Leases (v0.1). Every provider step re-checks `lease_owner` before writing. |
| Crash during upload | `provider_phase = uploading`. Re-uploading is free, so the new lease owner uploads again. |
| Crash after `provider_submitted_at` is set but before a prediction ID is recorded | Recovery sees `submitting` with no `provider_job_ref` → attempt `failed` / `provider_submit_unknown`. Never re-sent. |
| Crash during polling | The new lease owner continues polling the stored prediction ID. |
| Crash during download | Download again from the stored status (the delivery URL is re-read from the status endpoint, never stored). |
| Duplicate submit / retry | v0.1 rules (quote uniqueness, `state='failed'` guard), plus live retry needing a matching `approved_total` and a budget check in the same transaction. |
| Budget race between two submits | The budget check and the ledger insert run in one `BEGIN IMMEDIATE` transaction at the moment of submitting to Pruna. Submit also pre-checks for an early error. |

## 8. State machine (live attempt)

```
queued ──claim──▶ running/uploading ──files ok──▶ running/submitting ──201 + id──▶ running/polling
                         │                               │                               │
                         │ upload error (retry ≤3)        │ 4xx definitive → failed (released)
                         ▼                               │ unknown → failed provider_submit_unknown
                       failed                            ▼                               │
                                                       failed                 succeeded ─┼─▶ running/downloading ──bytes stored──▶ succeeded (generation ready)
                                                                              failed/canceled/blocked ─▶ failed (code by status_code)
                                                                              > 30 min ─▶ failed provider_timeout
```

The generation state follows the attempt exactly as in v0.1 (`queued → running → ready | failed`). The phase is shown through the attempt fields.

## 9. Redaction (additions)

- Never logged or returned: the API key, Pruna file URLs (`urls.get`), delivery URLs (`generation_url`), and upload bytes.
- **Allowlist, no upstream free text** (QA rework, PR #2). `provider_detail_json` keeps only:
  - `status`, one of starting, processing, succeeded, failed or canceled (anything else becomes `unknown`);
  - `status_code`, an integer from 100 to 599;
  - `moderation.blocked` and `can_disable` (true only if literally `true`);
  - `moderation.phase`, `input` or `output`;
  - `moderation.categories`, lower-cased, matching `^[a-z][a-z0-9_]{0,39}$`, deduplicated, at most 10.

  Upstream `message`, `error`, `detail` and any other field are dropped. Every error message Tramela stores or shows is local copy written in the adapter; only an allowlisted category list or numeric status may be interpolated into it.
- **Origin and redirects.** The API key is sent only to URLs on the configured `TRAMELA_PRUNA_BASE_URL` origin and path, with no embedded credentials (`provider_unsafe_url` otherwise; checked before sending). The base URL must be https (http only for localhost tests). Requests use `redirect: 'manual'`, and any 3xx is an error (`provider_redirect_refused`; on create this is treated as "may have started", on status as `provider_failed`, on download as a retryable download failure that ends in `provider_output_lost`). A `generation_url` off the configured API is never fetched. A file `urls.get` off the configured API is replaced by the documented `/v1/files/{id}` path. Prediction and file IDs must match `^(?!.*\.\.)[A-Za-z0-9_-][A-Za-z0-9._-]{0,159}$` (real Pruna file IDs contain a dot; no leading dot and no `..`, so an ID can never be a `.` or `..` path segment). A `succeeded` status with no `generation_url` (seen live) is `provider_output_lost`, recoverable by the same prediction ID; recovery also accepts an older `provider_failed` attempt whose provider status was `succeeded`, for its own prediction ID only.
- Logs print generation and attempt IDs, the prediction ID, the phase and the code.
- The attestation text is fixed server-side. Client-supplied labels are trimmed to 120 chars and stripped of control characters.

## 10. Test fixtures (additions)

| Fixture | Use |
| --- | --- |
| v0.1 synthetic clips and references | Upload tests (re-uploaded as user files), fake-Pruna runs |
| Generated invalid files (in tests, not committed) | Truncated MP4, wrong magic bytes, an MP4 header claiming 130 s, an oversize body |
| `test/fake-pruna.js` | An in-process HTTP server implementing `POST /v1/files`, `POST /v1/predictions`, `GET /v1/predictions/status/:id` and `GET /v1/predictions/delivery/...`. The scenario is chosen by a marker in the instruction prompt (`[fake:block]`, `[fake:fail500]`, `[fake:hang-create]`, `[fake:lost-output]`, `[fake:input400]`) or by key (`bad-key` → 401). It records every request so tests can assert one prediction per attempt and that no request reached the real host. |
