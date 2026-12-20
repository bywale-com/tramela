# Tramela v0.1: PRD

**Packet:** v0.1 · **Status:** authorized build · **Process:** [`docs/BUILD-PROCESS.md`](../BUILD-PROCESS.md) · **Companions:** [`INTERACTION-DESIGN.md`](./INTERACTION-DESIGN.md), [`DATA-MODEL.md`](./DATA-MODEL.md)

v0.1 proves the product's skeleton: **one Object Swap flow, end to end, through two real surfaces (manual browser UI and a real MCP server) over one shared set of services and one durable history.** It uses a deterministic **MOCK** provider and synthetic, rights-cleared fixtures only.

> Mock output is not character replacement, and it is not evidence of output quality or fidelity. Nothing in v0.1 says anything about real model quality or real economics.

---

## 1. Outcomes

Each outcome is an acceptance test that can be checked without reading code. "UI" means the manual browser interface at the quick-start URL. "MCP" means a real MCP client connected to Tramela's MCP server over Streamable HTTP (`/mcp`) or stdio. A REST call standing in for MCP does not count.

**O1. Quote before submit (UI).** Given the seeded workspace, when an operator picks the source fixture *Two figures*, sets Figure A to **Replace** with reference *Ember*, leaves Figure B on **Preserve**, and chooses **Get estimate**, then the UI shows an estimate clearly labelled **MOCK ESTIMATE · no charge**, with amount, currency, billable seconds, provider `mock` and an expiry countdown. No generation is created by quoting.

**O2. Explicit submit (UI).** Nothing runs until the operator presses **Approve & submit** on a current estimate. Afterwards the UI shows the new generation moving through **Queued → Running (progress) → Ready**, without a manual refresh.

**O3. Retrieve output (UI).** When the generation is Ready, the UI shows a playable output video labelled **Mock output: not a character replacement**, plus **Download** links for the video and the mock manifest. The downloaded bytes match the SHA-256 shown in the details panel.

**O4. Same flow over MCP.** A real MCP client can call `tramela_list_assets`, `tramela_quote_object_swap`, `tramela_submit_generation`, `tramela_get_generation` (until `ready`) and `tramela_get_artifact`, and receives the output video bytes as an embedded MCP resource whose SHA-256 matches the record.

**O5. Cross-surface history.** A generation submitted over MCP appears in the UI History with origin **MCP** and the client name. A generation submitted in the UI can be listed, inspected and retrieved over MCP with origin `ui`. Both surfaces show the same generation ID, state, estimate snapshot and output hash.

**O6. Stale approval rejected.** Submitting with an expired quote fails with `quote_expired`. Submitting a request that differs from the quoted one fails with `quote_mismatch`. Submitting with an approved total that differs from the quote's snapshot fails with `estimate_mismatch`. In each case no generation is created. In the UI, changing any input after quoting marks the estimate **Out of date** and disables submit until it is re-estimated.

**O7. Duplicate submissions are safe.** Submitting the same quote twice, from either surface or both, results in exactly one generation and one first attempt. The second response returns the same generation ID with `deduplicated: true`. Double-clicking **Approve & submit** creates one generation. Reusing an idempotency key with a different quote fails with `idempotency_conflict`.

**O8. Controlled failure and recovery.** Using the source fixture *Failure drill*, the first attempt fails deterministically. The UI and MCP both show state **Failed** with error code `mock_provider_unavailable` and a human-readable message. **Retry** (UI) or `tramela_retry_generation` (MCP) creates attempt 2 under the same generation and the same approved estimate, and attempt 2 reaches **Ready**. A retry sent while a generation is queued or running does not create another attempt.

**O9. Persistence across refresh.** Reloading the browser on a generation's page, or on History, shows the same state and output. A partly filled Object Swap form and its current estimate survive a reload.

**O10. Persistence across restart.** Following the documented restart (stop the server process, start it again), all quotes, generations, attempts, events and outputs are still present. A generation that was queued or running when the process stopped resumes and reaches Ready without being resubmitted.

**O11. Initiating surface recorded.** Every generation records `origin` (`ui` or `mcp`) and, for MCP, the client name reported in `initialize`. Every state change records which surface or worker caused it. Both are visible in the UI details panel and in `tramela_get_generation`.

**O12. Future capabilities honest.** Motion Transfer and Prompt-to-Video appear only as disabled "Not in v0.1" entries. They are never operational tabs, they accept no input, and MCP exposes no tools for them. `tramela_list_capabilities` reports them as `planned`.

## 2. Scope and non-goals

### In scope

- The Object Swap capability: request shape, validation, quote, approval, submit, status, retry and retrieval.
- A deterministic **mock provider** (time-based progress, fixture output, one scripted failure).
- One local workspace with durable storage: SQLite for records, the local filesystem as the object store for bytes.
- A manual browser UI: Object Swap composer, History, Generation detail, Library, details panel.
- An MCP server sharing the same services: Streamable HTTP at `/mcp` on the same process, and a stdio entry point for clients that launch servers themselves.
- Background worker(s) with leases and restart recovery.
- Automated tests, a browser smoke script, an MCP smoke script, and EVIDENCE.md.

### Non-goals (v0.1)

- Live inference, any real provider (Pruna, fal, BytePlus, Higgsfield, self-hosting), paid calls or provider accounts.
- Uploading user media, and any external media upload. Inputs come from the seeded synthetic fixture library only. *(Reason: keeps v0.1 rights-clean and keeps private media out of a link-visible repo.)*
- Real authentication, multi-user use, or more than one workspace in the UI. The model is workspace-scoped from the start, but v0.1 runs one local workspace.
- Billing, payments, credits or a ledger beyond the estimate snapshot recorded with each generation.
- Deployment, hosting, a public developer API, Tessera integration, or changes to Tessera.
- Motion Transfer and Prompt-to-Video functionality.
- Arbitrary object replacement. Object Swap means **character** replacement only.
- Any quality or fidelity claim.

## 3. Modules and submodules

| Module | Submodules | Owns |
| --- | --- | --- |
| **core** | `config`, `ids`, `clock`, `errors`, `canonical` (canonical JSON + hashing) | Runtime configuration, ID generation, an injectable clock (for tests), typed errors with stable codes. |
| **store** | `db` (SQLite open, pragmas, migrations), `objects` (byte store) | Durable records. Bytes on disk under content keys. |
| **services** | `workspace`, `assets`, `quotes`, `generations`, `events` | **The only business logic.** Both surfaces call these and nothing else. |
| **capabilities/object-swap** | `validate`, `normalize`, `estimate` | Request schema, normalization, mock estimate rules. |
| **providers/mock** | `plan`, `advance`, `produce` | Deterministic timing, the scripted failure, output production from fixtures. |
| **worker** | `claim`, `lease`, `recover`, `tick` | Moving attempts through their states. Lease-based, so more than one process is safe. |
| **surfaces/http** | static UI, `/api/*` JSON routes for the UI, byte streaming, `/mcp` | Transport only: parse, call a service, serialize. |
| **surfaces/mcp** | tool registry, Streamable HTTP session handling, stdio entry | Transport only: MCP tool schemas mapped onto service calls. |
| **ui** | shell, router, composer, history, detail, library, details panel, theme | The manual surface. |
| **fixtures** | synthetic media, manifest, generator script | Rights-cleared test inputs and the mock output template. |

## 4. UI / MCP contract

### Principle

Both surfaces call the same service functions, with a context of `{ workspaceId, surface: 'ui' | 'mcp', client }`. Neither surface holds business rules. Error codes are identical across surfaces. The UI's `/api/*` routes are the UI's private transport. MCP never calls them.

### Operations

| Operation | Service | UI route | MCP tool |
| --- | --- | --- | --- |
| List capabilities | `workspace.capabilities` | `GET /api/workspace` | `tramela_list_capabilities` |
| List assets | `assets.list` | `GET /api/assets` | `tramela_list_assets` |
| Quote | `quotes.create` | `POST /api/quotes` | `tramela_quote_object_swap` |
| Read quote | `quotes.get` | `GET /api/quotes/:id` | (included in quote result) |
| Submit | `generations.submit` | `POST /api/generations` | `tramela_submit_generation` |
| Inspect | `generations.get` | `GET /api/generations/:id` | `tramela_get_generation` |
| History | `generations.list` | `GET /api/generations` | `tramela_list_generations` |
| Retry | `generations.retry` | `POST /api/generations/:id/retry` | `tramela_retry_generation` |
| Retrieve | `assets.get` + `objects.read` | `GET /api/assets/:id/content` | `tramela_get_artifact` (embedded resource blob) |

### Object Swap request (identical on both surfaces)

```json
{
  "source_asset_id": "ast_…",
  "mappings": [
    { "figure": "fig_a", "action": "replace", "reference_asset_id": "ast_…" },
    { "figure": "fig_b", "action": "preserve" }
  ],
  "preserve": { "background": true, "lighting": true, "camera_motion": true, "audio": true },
  "output": { "resolution": "720p", "aspect_ratio": "source" }
}
```

Validation rules:

- The source must be a `source_video` in the workspace.
- Every figure in the source must be mapped exactly once, with no unknown figures.
- At least one mapping must be `replace`.
- A `replace` mapping needs a `reference_image` asset in the workspace. A `preserve` mapping must not have one.
- `preserve` and `output` default to the values above when omitted.
- In v0.1, `resolution` only accepts `720p` and `aspect_ratio` only accepts `source`.

### Submit

Input: `{ quote_id, request, approved_total, idempotency_key? }`. The server normalizes `request` and recomputes its hash. It rejects:

| Code | When |
| --- | --- |
| `validation_failed` | The request is invalid (details list each field). |
| `not_found` | A quote, asset or generation is not in this workspace. |
| `quote_expired` | `now ≥ quote.expires_at` (default TTL 15 min). |
| `quote_mismatch` | The normalized request hash ≠ the quote's request hash. |
| `estimate_mismatch` | `approved_total` ≠ the quote's estimate total. |
| `idempotency_conflict` | This idempotency key was already used for a different quote. |
| `invalid_state` | The operation isn't allowed in the current state (for example, retrying a Ready generation). |

If the quote has already been consumed, the response is the existing generation with `deduplicated: true` (HTTP 200, never a second generation).

### Generation view (both surfaces)

`id, capability, state (queued|running|ready|failed), progress (0–100), origin, origin_client, created_at, updated_at, completed_at, request, request_hash, estimate (snapshot), attempts[], outputs[] {asset_id, kind, media_type, byte_size, sha256, label}, error {code, message} | null, events[] {at, type, from, to, surface, client}`.

## 5. Fixtures and failure cases

**Fixtures.** These are synthetic, generated by `fixtures/generate.sh` with ffmpeg test sources, and dedicated to the public domain (CC0). They contain no people, likenesses or third-party media. Details are in DATA-MODEL § 11.

| Fixture | Role | Notes |
| --- | --- | --- |
| `two-figures` | source video, 4 s | Figures `fig_a` (left), `fig_b` (right). The happy path. |
| `failure-drill` | source video, 4 s | One figure `fig_a`. The mock fails attempt 1 deterministically. |
| `ember` | reference image | A synthetic "character" glyph. |
| `moss` | reference image | A synthetic "character" glyph. |
| `mock-output-template` | provider template | Copied into each Ready output. Burned-in "MOCK OUTPUT" label. Not a library asset. |

**Failure cases exercised**

| Case | Expected |
| --- | --- |
| Failure drill, attempt 1 | `failed`, `mock_provider_unavailable`, retry offered. |
| Retry after failure | Attempt 2 → `ready`. |
| Retry while queued or running | No new attempt, `deduplicated: true`. |
| Expired quote | `quote_expired`, nothing created. |
| Request changed after quote | `quote_mismatch`, nothing created. UI shows Out of date. |
| Wrong approved total | `estimate_mismatch`. |
| Duplicate submit (same quote) | One generation, `deduplicated: true`. |
| Idempotency key reused for another quote | `idempotency_conflict`. |
| Asset from another workspace | `not_found` (tested at service level). |
| Process stopped mid-run | Resumes after restart, reaches `ready`. |
| Invalid mapping (no replace, missing reference, unknown figure) | `validation_failed` with field details. UI blocks before quoting. |
| Connection loss in the UI | Banner with backoff. Recovers when the server returns. |

## 6. Delivery evidence

`docs/v0.1/EVIDENCE.md` (written at handoff) maps every outcome to its proof:

- **Automated (`npm test`):** service tests for O1/O2 logic and O6–O11 (with an injected clock for expiry), and an MCP integration test using the official MCP SDK **client** over Streamable HTTP and stdio (O4, O5, O7, O8, O11, O12), plus a restart test that kills a child server process mid-run (O10).
- **Browser smoke (`npm run smoke:browser`):** Playwright drives a real Chromium through O1–O3, O5 (a generation created over MCP shows in the UI), O6 (UI Out of date), O8 (retry), O9 (reload) and O12.
- **MCP smoke (`npm run smoke:mcp`):** a standalone real MCP client script against a running server. It prints each tool call and result summary.
- **Manual steps for Travis:** a quick-start and click-path, plus an MCP client config snippet for independent verification.

## 7. Decisions

| # | Decision | Reason |
| --- | --- | --- |
| D1 | Node.js 22 (ESM JavaScript, no build step). SQLite via built-in `node:sqlite`. Vanilla HTML/CSS/JS UI. | Fewest moving parts and no native builds, so a clean checkout runs with `npm install && npm start`. |
| D2 | One process serves the UI, `/api`, `/mcp` and a worker. `npm run mcp:stdio` starts a stdio MCP server with its own worker against the same data directory. | Satisfies "real MCP client" for HTTP-capable and stdio-only clients. Leases make two workers safe. |
| D3 | The library holds fixtures only. There is no upload in v0.1. | Rights-clean, and no private media. |
| D4 | The quote is the unit of approval. A consumed quote returns its generation (deduplicated). Submit re-sends the full request, and the server re-hashes it. | Duplicate safety without relying on clients to send idempotency keys, and real mismatch detection. |
| D5 | Retry reuses the generation and its approved estimate, and adds an attempt. Mock retries cost nothing. Real-provider retry charging is an open decision (OD3). | Keeps one generation per approval. History stays legible. |
| D6 | The mock provider is time-based (queue 1.5 s, run 4 s by default, configurable). A job that would have finished during downtime completes on resume. | Deterministic, testable, and restart-safe without background timers. |
| D7 | Local only: binds `127.0.0.1`. No auth in v0.1. `/mcp` validates the Host header (DNS-rebinding protection). `/api` writes require an `X-Tramela-Client` header (CSRF guard). | Safe for local verification with no credentials to manage. Real auth is OD1. |
| D8 | Mock estimate rate: `0.05 MOCK-USD/second` of source footage. It is labelled mock everywhere and corresponds to no real price. | Exercises the estimate and approval path without implying real pricing. |
| D9 | Inter is served locally from the `@fontsource-variable/inter` package (OFL). Icons are small hand-drawn outline SVGs. | No runtime calls to font CDNs. |
| D10 | *(build)* MCP tools are namespaced `tramela_*`. Asset bytes are also readable as the MCP resource template `tramela://assets/{asset_id}`. | Avoids tool-name collisions in clients with many servers. Resources give clients a second standard way to retrieve outputs. |
| D11 | *(build)* The default data directory is `<repo>/var`, whatever the working directory (overridable via `TRAMELA_DATA_DIR`). | MCP clients launch stdio servers from arbitrary directories. Anchoring the path keeps the stdio server and `npm start` on the same history. |
| D12 | *(build)* Playwright is not a project dependency. `npm run smoke:browser` resolves it from the project, then from the global npm root. | Avoids pulling a browser download into `npm install` for people who only run the app. The smoke script is a verification tool. |
| D13 | *(build)* The browser smoke treats `ERR_CONNECTION_REFUSED` console messages as expected **only** during its deliberate kill/restart window. Every other console error fails the smoke. | The outage is induced on purpose to test O10 and the connection banner. |

## 8. Open decisions

| # | Question | Owner | Blocks |
| --- | --- | --- | --- |
| OD1 | Authentication model and how MCP clients authenticate to a hosted workspace (OAuth for MCP, tokens). | Founder / Travis | Any hosted or deployed version. |
| OD2 | First real provider and the commercial-use terms review. | Founder | v0.3 (real provider on Object Swap). |
| OD3 | Who pays for provider retries and failed generations, and how that shows up in estimates. | Founder | Real-provider retry semantics. |
| OD4 | Data retention for user media and outputs, and deletion guarantees. | Founder | User uploads. |
| OD5 | Whether user uploads come before or with the first real provider, and the rights attestation UX for them. | Travis / Founder | v0.3 scope. |
| OD6 | Pricing structure (subscription, credits, PAYG). The v0.1 mock estimate is not a pricing decision. | Founder | Any customer-facing price. |
