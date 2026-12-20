# Tramela v0.3: PRD

**Packet:** v0.3 · **Status:** authorized build (the founder said "go ahead with v0.3", 20 Dec 2026) · **Builds on:** [v0.1](../v0.1/PRD.md) · **Process:** [`docs/BUILD-PROCESS.md`](../BUILD-PROCESS.md) · **Companions:** [`INTERACTION-DESIGN.md`](./INTERACTION-DESIGN.md), [`DATA-MODEL.md`](./DATA-MODEL.md)

v0.3 replaces the fake generation step with a **real provider (Pruna)** for **Object Swap**. Everything v0.1 proved (UI and MCP over the same services, explicit approval, duplicate safety, retry, durable history) still holds. Now real footage goes in, real money is spent, and real output comes back.

The questions v0.3 exists to answer: *does live character replacement work through Tramela end to end, what does it actually cost per clip, and is the output good enough for client zero?* Tramela can answer the first two. The third is judged by people (Dots, client zero, the founder).

Motion Transfer and Prompt-to-Video stay for **v0.6** (PRD v0.1 O12 still applies in v0.3).

> Public-safety reminder: this repository and its PRs are link-visible. Real footage, uploads, outputs, screenshots of them, Pruna file or delivery URLs, and the API key never go into the repo, PRs or evidence. Evidence uses IDs, hashes, timings and costs only.

---

## 1. Outcomes

Each outcome is an acceptance test. "Live" means a Pruna engine is selected. "Configured" means a Pruna key is available and a live budget greater than zero is set (§ 4).

**V1. Engines are honest about availability.** The composer and `tramela_list_capabilities` list three Object Swap engines: **Mock** (default, no charge), **Pruna p-video-replace** and **Pruna p-video-2-pro-replace**. When live is not configured, the Pruna engines are visible but disabled, with "Live provider not configured", and quoting them fails with `live_not_configured`. When it is configured, they are enabled and the remaining budget is shown.

**V2. Upload with rights attestation (UI, MCP, CLI).**
- A source clip (MP4/MOV, 1–120 s, ≤ 100 MB) can be added from the Library, `tramela_upload_asset` or `npm run import`. So can a reference image (PNG/JPEG/WebP, ≤ 20 MB).
- A source declares 1–2 figures (label + position).
- Every upload requires an explicit rights attestation. Without it the upload fails with `rights_attestation_required`.
- Duration is read from the file itself. Files that can't be parsed, or that break the limits, fail with `validation_failed`.
- An upload made through MCP appears in the UI Library, and the reverse.

**V3. Live estimate.**
- A live quote shows **LIVE ESTIMATE · charged to your Pruna account**: model, resolution, whole billable seconds × Pruna list rate, the total in USD, and the budget remaining after this charge.
- Quoting is free and creates nothing at Pruna.
- If the committed spend plus this estimate would exceed the budget, the quote still returns but is flagged `over_budget: true`, and submit fails with `budget_exceeded`.

**V4. Explicit live approval.**
- In the UI, a live submit additionally requires ticking "I approve a charge of about $X to the Pruna account". Over MCP, `approved_total` must equal the live estimate, as in v0.1.
- All v0.1 approval rules apply unchanged: `quote_expired`, `quote_mismatch`, `estimate_mismatch`, deduplication, `idempotency_conflict`.

**V5. Live run end to end.**
1. A submitted live generation uploads its inputs to Pruna and creates exactly one Pruna prediction.
2. It polls Pruna until the prediction finishes.
3. It **downloads the output into Tramela's own storage** before Pruna's one-hour deletion.
4. It reaches **Ready**.
5. The output plays and downloads in the UI, can be retrieved over MCP, and is labelled **AI-generated · Pruna <model>**.
6. The manifest records the Pruna prediction ID, model, resolution, estimated cost and timings.

**V6. Provider failures are mapped, and paid work is never silently repeated.**

| Pruna outcome | Tramela state / code | Retry |
| --- | --- | --- |
| Moderation or safety block (`status_code` 422) | `failed` · `provider_blocked` (with categories) | Offered with a warning. Usually needs changed inputs. |
| Input rejected (400) | `failed` · `provider_input_rejected` | Offered. Usually needs changed inputs. |
| Moderation unavailable (503) | `failed` · `provider_unavailable` | Offered |
| Other failure (500) / canceled (499) | `failed` · `provider_failed` / `provider_canceled` | Offered |
| Create call outcome unknown (timeout, connection reset, crash mid-call) | `failed` · `provider_submit_unknown` | Offered. The founder or Dots checks the Pruna dashboard first. |
| No result within 30 min | `failed` · `provider_timeout` | Offered |
| Output could not be downloaded within the window | `failed` · `provider_output_lost` | Offered |
| Key rejected (401/403) | `failed` · `provider_auth_failed` | Not until the key is fixed |

Tramela **never automatically re-submits** a Pruna prediction. Retrying a failed live generation is an explicit action that shows the new charge, requires re-approval (UI checkbox / MCP `approved_total`), and is checked against the budget.

**V7. No double charge on duplicates or restarts.**
- Duplicate submits (v0.1 O7) create one generation and one Pruna prediction.
- If the server stops while a prediction is running, it resumes **polling the same prediction ID** after restart.
- If it stops after starting the create call but before recording a prediction ID, the attempt becomes `provider_submit_unknown`. It is not re-created.

**V8. Spend is visible and capped.**
- Every live attempt records its estimated cost at the moment it is sent to Pruna.
- The workspace shows the live budget, committed spend (an estimate) and remaining budget, in the UI and in `tramela_list_capabilities`.
- Submit and retry refuse to go over budget.
- Estimates are reconciled against the Pruna dashboard by a person, and recorded in EVIDENCE.

**V9. Parity and regression.** Mock stays the default engine. All v0.1 outcomes (O1–O12) still pass with the Mock engine, and the cross-surface rules (O5, O11) hold for live runs and uploads.

**V10. Privacy.**
- Uploaded media and live outputs are stored only under the local data directory and sent only to Pruna.
- No uploaded byte, Pruna file or delivery URL, or API key appears in logs, API responses, MCP responses, the repo or the evidence.
- No upstream free text from Pruna is stored or shown; the key never leaves the configured origin, and redirects are not followed (E12).

**V11. Live smoke (limited to the approved spend; see P1).**
- **Approved (PM checkpoint, 20 Dec 2026):** exactly **one** Pruna `p-video-replace` prediction at **720p**, at most **US$0.30 before tax**. That is at most 10 billable seconds at $0.03/s. No retry, no second prediction, no top-up, no other model or resolution.
- The run is configured so Tramela itself refuses anything beyond that: `TRAMELA_LIVE_BUDGET_USD=0.30`, `TRAMELA_LIVE_ENGINES=pruna:p-video-replace@720p`, `TRAMELA_LIVE_MAX_PREDICTIONS=1`. The source clip is at most 10 s.
- If a prediction already exists (it reached Pruna, recorded or not), it is **recovered by its prediction ID** and its artifact downloaded. Nothing is submitted again. A `provider_submit_unknown` outcome is checked on the Pruna dashboard, not retried.
- The one result reaches Ready via MCP and appears in the UI. After a restart, the browser and MCP both read the **same locally saved MP4** (same asset ID and SHA-256) with no further Pruna request. EVIDENCE records prediction ID, timings, estimated cost and the SHA-256, never the media, file or delivery URLs, or the key.
- **`p-video-2-pro-replace` is proved only against fake Pruna.** Its live test is recorded as **not run** unless separately authorized.
- Real input and output media and credentials stay out of the repo, GitHub and the session conversation.
- **Quality is judged by Dots, client zero or the founder, outside acceptance.** v0.3 passes on plumbing and cost visibility, not on output quality.

## 2. Scope and non-goals

### In scope

- A Pruna adapter for `p-video-replace` and `p-video-2-pro-replace` (async: upload → predict → poll → download).
- Engine selection, live estimates from documented list prices, a budget cap, and a spend ledger.
- Uploads (UI, MCP, CLI) with rights attestation, local storage, and MP4/MOV duration parsing without ffmpeg.
- Building the instruction from the figure mapping, plus an optional free-text instruction and an optional seed.
- Provider failure mapping, explicit re-approved retry, and restart-safe polling.
- A fake Pruna server for automated tests (no test ever calls the real API).
- One authorized live smoke: a single `p-video-replace` 720p prediction (V11). Both engines are implemented and proved against fake Pruna.

### Non-goals (v0.3)

- Motion Transfer and Prompt-to-Video (v0.6).
- Choosing other providers (fal, BytePlus, self-hosted).
- Hosting, deployment, authentication, or remote access for Dots. Dots runs Tramela locally (see the v0.1 EVIDENCE quick-start).
- Customer pricing, markup or billing. Estimates show Pruna's list cost only.
- Automatic quality scoring.
- Resolutions above 1080p (they cost more and are upscaled from 768p anyway).
- Turning off Pruna's safety filter. Exposing `enable_copyright_filter` (it stays at Pruna's default, off).
- Deleting uploads (retention is still open decision OD4).

## 3. Modules (changes from v0.1)

| Module | Change |
| --- | --- |
| `capabilities/object-swap` | Request gains `engine`, `instruction`, `seed`, and engine-specific resolution. It validates the figure count against the engine's limit (p-video-replace: up to 3 references; p-video-2-pro-replace: up to 2). |
| `engines` (new) | Engine catalogue: ID, provider, model, allowed resolutions, list price per second (with source URL and "as of" date), max references, live flag. |
| `providers/pruna` (new) | HTTP client: `uploadFile`, `createPrediction`, `getStatus`, `download`. Maps errors to Tramela codes. It never logs the key or file URLs. |
| `providers/mock` | Unchanged (engine `mock`). |
| `worker` | Async provider steps run with an in-flight guard. Leases are renewed during long calls. Pruna phases: `uploading → submitting → polling → downloading`. Recovery rules per phase (DATA-MODEL § 8). |
| `services/assets` | `upload()` with validation, attestation, duration parsing and figure declaration. Origin `upload`. |
| `services/spend` (new) | Budget, committed spend, and budget checks on submit and retry. |
| `services/generations` | Live retry requires `approved_total`. Live submit checks the budget. |
| `media/mp4` (new) | Reads duration and dimensions from MP4/MOV `moov/mvhd`/`tkhd` boxes. |
| `surfaces/http` | `POST /api/assets` (raw upload body with metadata headers, up to 100 MB). `/mcp` body limit raised to 150 MB. |
| `surfaces/mcp` | `tramela_upload_asset`. Engine fields on quote. `approved_total` on retry. Budget in capabilities. |
| `ui` | Library upload forms, engine selector, LIVE estimate and approval checkbox, provider status, AI-generated labelling, budget line. |
| `cli` (new) | `npm run import`: upload a local file into the workspace. |

## 4. Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `PRUNA_API_KEY` | unset | The key, sent in the `apikey` header. Where a network proxy injects the key (as in the cloud build environment), set a placeholder such as `proxy-injected`. |
| `TRAMELA_LIVE_BUDGET_USD` | `0` | The live spending cap for this data directory. `0` disables live engines entirely. |
| `TRAMELA_LIVE_ENGINES` | all Pruna engines | Comma-separated live engines this process may submit to, each optionally pinned to one resolution (`pruna:p-video-replace@720p`). Others are shown as disabled ("not enabled for this run"). |
| `TRAMELA_LIVE_MAX_PREDICTIONS` | `0` (no limit) | Maximum Pruna create requests ever sent from this data directory. Rejected, failed and released attempts are included; upload failures before the create step are not. Checked with the budget in the same transaction. |
| `TRAMELA_PRUNA_BASE_URL` | `https://api.pruna.ai` | Overridden by tests to point at the fake server. |
| `TRAMELA_PRUNA_POLL_MS` | `3000` | Pruna recommends polling every 2–5 s for video. |
| `TRAMELA_PRUNA_TIMEOUT_MIN` | `30` | Poll deadline. |

Live is "configured" only when a key **and** a budget greater than zero are set. The key and budget live in the process environment only, never in the database or the repo.

## 5. UI / MCP contract changes

**Request (both surfaces):**

```json
{
  "source_asset_id": "ast_…",
  "mappings": [ { "figure": "fig_a", "action": "replace", "reference_asset_id": "ast_…" }, { "figure": "fig_b", "action": "preserve" } ],
  "preserve": { "background": true, "lighting": true, "camera_motion": true, "audio": true },
  "output": { "resolution": "720p", "aspect_ratio": "source" },
  "engine": "mock | pruna:p-video-replace | pruna:p-video-2-pro-replace",
  "instruction": "optional, ≤ 500 chars",
  "seed": 1234
}
```

- `engine` defaults to `mock`. `output.resolution` must be one the engine allows: mock `720p`; p-video-replace `720p`/`1080p`; p-video-2-pro-replace `480p`/`768p`/`1080p`.
- **How the mapping becomes a Pruna request.** Replaced figures supply `images` in figure order. Tramela writes the `instruction_prompt` from the mapping ("The person on the left (Figure A) becomes the person in image 1; keep Figure B unchanged…"), plus the preservation choices and the user's free-text instruction. `preserve.audio` maps to `save_audio: true, ignore_audio: false`. The other preservation choices are **instructions to the model, not guarantees**.

**New and changed tools and routes**

| Operation | UI route | MCP tool |
| --- | --- | --- |
| Upload asset | `POST /api/assets` (body = bytes; headers `X-Asset-Kind`, `X-Asset-Label`, `X-Asset-Filename`, `X-Rights-Attestation: yes`, `X-Figures` JSON) | `tramela_upload_asset { kind, filename, label, content_base64, figures?, rights_attestation: true }` |
| Capabilities + budget | `GET /api/workspace` (adds `engines`, `live`) | `tramela_list_capabilities` (adds `engines`, `live`) |
| Retry | `POST /api/generations/:id/retry { approved_total? }` | `tramela_retry_generation { generation_id, approved_total? }` (required for live) |

**New error codes:** `live_not_configured`, `live_engine_not_enabled` (engine or resolution outside `TRAMELA_LIVE_ENGINES`), `budget_exceeded`, `prediction_limit_reached` (`TRAMELA_LIVE_MAX_PREDICTIONS` used up), `rights_attestation_required`, `payload_too_large`, plus the provider codes in V6.

**Operator CLIs (no MCP or UI equivalent):** `npm run import` adds a local file with the same checks and attestation as an upload. `npm run recover -- GENERATION_ID PREDICTION_ID` re-attaches a prediction that already exists at Pruna (for example after `provider_submit_unknown`, with the ID read from the Pruna dashboard) to the failed live attempt. The running worker then polls and downloads it. Recovery never creates a prediction and adds no spend (V11).

## 6. Fixtures and failure cases

- **Automated tests** use a **fake Pruna server** (`test/fake-pruna.js`) that implements the documented endpoints and response shapes: files, predictions, status, delivery. Scripted scenarios:
  - success after N polls;
  - 422 moderation block;
  - 400 input rejected;
  - 500 failure;
  - create call hangs (submit unknown);
  - delivery fails (output lost);
  - 401 bad key.

  Tests assert that the real host is never contacted.
- **Upload tests** use the synthetic v0.1 fixtures and generated invalid files: truncated MP4, too long, wrong type.
- **Live smoke:** exactly the one approved prediction (V11): `p-video-replace`, 720p, a clip of at most 10 s supplied and rights-cleared by Dots or the founder. **Neither the clip nor the output is ever committed or pasted into the conversation.**

## 7. Delivery evidence

`docs/v0.3/EVIDENCE.md`:
- automated test output (fake Pruna);
- a v0.1 regression run;
- browser and MCP smoke results for uploads and live engines against the fake server;
- the one authorized live smoke (prediction ID, timings, estimated cost, output SHA-256, restart re-read via browser and MCP), and the Pro live test marked **not run**;
- a person's reconciliation of the estimate against the Pruna dashboard;
- unverified items.

## 8. Decisions

| # | Decision | Reason |
| --- | --- | --- |
| E1 | Offer **both** Pruna replace models as engines. | Cost/quality comparison is the point of v0.3. p-video-replace (LTX-2 based, $0.03/s at 720p) is cheaper. p-video-2-pro-replace ($0.05–0.12/s) is documented to keep other people, background and audio and to take "who replaces whom" instructions, which matches our figure mapping. Prices as listed on docs.api.pruna.ai, 20 Dec 2026. |
| E2 | Async mode only. Poll every 3 s. | Pruna recommends async for video. Sync mode risks 504s. |
| E3 | Tramela never auto-resubmits a Pruna prediction. Unknown create outcomes fail closed (`provider_submit_unknown`). | Pruna documents no idempotency key, so a blind retry could double-charge. |
| E4 | Live retry needs re-approval and a budget check. | Each Pruna prediction is a new charge. This settles open decision OD3 for v0.3 only (founder-paid testing). The customer-facing policy is still open. |
| E5 | Outputs are downloaded immediately into Tramela storage. | Pruna deletes uploads and outputs within one hour (Terms § 6.5). |
| E6 | The budget cap is enforced by Tramela on **estimated** list cost. Committed spend counts every attempt that reached the create call, including failed ones. | There is no Pruna usage API in the docs. Counting failed attempts errs toward overestimating. |
| E7 | Uploads require attestation and stay local, apart from going to Pruna. | Rights-clean testing. No private media in the repo. |
| E8 | Duration comes from a built-in MP4/MOV parser. There is no ffmpeg runtime dependency. | Keeps `npm ci && npm start` working on any machine Dots uses. |
| E9 | Pruna's safety filter stays on (its default). The copyright filter stays off (its default). | Disabling safety filters is a policy decision for the founder. |
| E10 | The v0.3 work goes on a dedicated branch, `claude/tramela-v0.3`, stacked on v0.1. Its draft PR targets the v0.1 branch. | One packet per branch (BUILD-PROCESS § 6). The diff stays readable while v0.1 is still unverified. |
| E11 | Live spend is limited by three independent checks: the budget, an engine allowlist and a prediction-count cap. | PM checkpoint: the approval is one prediction of one model. A budget alone would allow a second, shorter clip or a retry. **QA rework (PR #2):** the request count is separate from money. A definitive rejection releases the estimated money but still uses the allowance, so a rejected request can't be followed by a second one. |
| E12 | The Pruna adapter keeps only allowlisted structured fields, writes all error copy locally, sends the key only to the configured origin, and never follows redirects. | QA rework (PR #2), before any live smoke. Upstream free text can't reach the database, UI or MCP; a redirect can't move the key or the download to another host. Consequence: if Pruna's delivery endpoint redirects to a CDN, the download fails (`provider_output_lost`) rather than being followed. See EVIDENCE §7. |

## 9. Open decisions

| # | Question | Owner | Blocks |
| --- | --- | --- | --- |
| P1 | **Live smoke budget.** *Partly settled (PM checkpoint, 20 Dec 2026):* one `p-video-replace` 720p prediction, max US$0.30 before tax, no retry or top-up. The earlier $10 suggestion is **not approved**. Still open: any further live spend (a Pro live test, Dots' quality runs). | Founder | Further live runs |
| P2 | Pruna Terms § 12: Pruna may use the customer's name and logo as a commercial reference by default. Opt out? | Founder | Nothing technical |
| P3 | Pruna Terms § 10(h): AI-generated disclosure where law or platforms require it. How Tramela labels outputs for creators (v0.3 labels them in the UI and manifest only). | Founder | Customer release |
| P4 | Model licences: p-video-replace and p-video-animate are LTX-2 based (their own licence). p-video-2-pro is under the MiniMax H3 terms (Terms § 7.2), which must be passed on to Tramela's users. A commercial-use review is needed before offering to other creators. | Founder | Customer release |
| P5 | Whether a 2-person, left-to-right mapping is good enough, or creators need per-frame targeting. | Dots / client zero | v0.6 scope |
| P6 | If Pruna's delivery endpoint answers with a redirect (for example to a CDN), Tramela refuses it (E12) and the one approved run would end `provider_output_lost` after being charged. Before the live run: confirm from Pruna's docs or support that `generation_url` serves bytes directly, or approve a narrow exception (follow one redirect, without the API key, only to named https hosts). | PM / founder | V11 live run |
| OD1, OD4, OD5, OD6 | Carried over from v0.1 (auth, retention, upload rights UX for customers, pricing). | Founder | Hosting / release |
