# Tramela v0.3: Evidence

**Packet:** v0.3 · Branch `claude/tramela-v0.3`, stacked on v0.1 (`claude/compassionate-carson-4sebx3`) · Status: **implementation verified against fake Pruna. The one authorized live prediction was sent on 20 Dec 2026: Pruna ran it and reported success, but returned no result link, so no output exists locally yet (§6).** Not ready for release until Travis independently checks both surfaces.

## 1. Branch and commits

| SHA | What |
| --- | --- |
| `9d4797e` | Docs gate: PRD, interaction design, data model (pushed and verified before any code) |
| `b97c0c3` | PM checkpoint: V11 / P1 corrected to the single approved run; decision E11 (three spend guards) |
| `e08345b` | Core: Pruna adapter, live worker path, spend ledger, uploads, fake Pruna, live tests |
| `0fa1f4e` | Surfaces: upload route and MCP tool, live engines in MCP, retry approval, `import` and `recover` CLIs, end-to-end restart test |
| `299aff4` | UI: uploads, engine selector, live estimate and approval, live run states, retry confirmation; `smoke:live` |
| `7e6fce0` | First evidence (independently retested by QA: 27/27 and fake-Pruna smoke passed) |
| `90eca8e` | **QA rework:** request allowance separated from spend; Pruna adapter hardened (allowlisted fields, local error copy, configured origin only, no redirects); regressions and smoke phase C |
| next commit | **Live-run fixes:** dotted Pruna file IDs accepted; "succeeded with no result link" is a recoverable `provider_output_lost`; recovery accepts a succeeded-but-unfetched prediction by its own ID; 3 regressions; live-run record (§6) |

## 2. What is and isn't authorized

- **Approved (PM checkpoint, 20 Dec 2026):** one Pruna `p-video-replace` prediction at 720p, at most US$0.30 before tax. No retry, top-up or other model. The earlier $10 suggestion is not approved.
- **Status:** **the one approved prediction has been sent (§6). The allowance is used up: `predictions_sent` 1 of 1, $0.24 committed.** No further prediction will be sent without new authorization. Other calls to Pruna were free: file uploads, status reads, and one 1×1-pixel test upload to learn the upload reply's field names.
- **`p-video-2-pro-replace` live test: NOT RUN.** It needs separate authorization. Both engines are proved against fake Pruna only.
- The container used for this work has no `PRUNA_API_KEY` or `TRAMELA_LIVE_BUDGET_USD` set, so live mode cannot turn on by accident.

## 3. Environment

Node v22.23.5 · Linux cloud container · Chromium via Playwright (pre-installed) · no ffmpeg needed at runtime. `package.json` now requires Node ≥ 22.21 (for `--use-env-proxy`, which `start`, `mcp:stdio` and `recover` pass so that Node's fetch follows `HTTPS_PROXY` where one is configured).

## 4. Verification from a clean clone at `90eca8e`

```bash
git clone --branch claude/tramela-v0.3 https://github.com/bywale-com/tramela.git && cd tramela
```

```bash
npm ci
```

```bash
npm test
```

```bash
npm run smoke:live
```

```bash
npm run smoke:browser
```

| Run | Result |
| --- | --- |
| `npm test` (32 tests: 14 v0.1 regression, 17 live service tests including 5 QA-rework regressions, 1 live end-to-end over HTTP + MCP with restart) | **32 / 32 pass** |
| `npm run smoke:live` (Chromium + MCP, fake Pruna, three phases) | **44 / 44 steps pass** |
| `npm run smoke:browser` (v0.1 browser regression) | **22 / 22 steps pass** |
| `npm run smoke:mcp` against `npm start` (HTTP), and `-- --stdio` | **all steps pass**, both transports, at `299aff4`. Not re-run at `90eca8e`: the rework does not touch the mock path, and `npm test` still drives real MCP clients over HTTP and stdio. |
| Regression check of the regression | With the old counting rule (released rows excluded) put back, the new "definitively rejected create" test **fails**; with the fix it passes. |
| `npm run import` / `npm run recover` | Import without `--i-have-the-rights` refused with `rights_attestation_required`. With it: uploaded, duration 4 s, figures declared. `recover` with an unknown generation answers `not_found`. |

**No real host was contacted by any test.** The live tests pass a guard `fetch` that fails on any host other than 127.0.0.1 and assert at the end that only 127.0.0.1 was seen. `test/helpers.js` refuses a non-localhost Pruna URL, and every spawned test server gets a blank key and a zero budget unless it is pointed at the fake.

## 5. What the tests prove (outcome → evidence)

| Outcome | Evidence |
| --- | --- |
| V1 engines honest about availability | `live.test.js` "V1"; smoke: Pro engine shown disabled with "Not enabled for this run"; clicking it does nothing |
| V2 uploads with attestation (UI, MCP, CLI) | `live.test.js` "V2"; `live-surfaces.test.js` (HTTP raw upload with URI-encoded headers, MCP base64); smoke: panel focus, Upload disabled until rights ticked, Esc returns focus, tags "Uploaded · Rights attested", attestation in details |
| V3 both engines end to end | `live.test.js` p-video-replace (720p, seed, instruction prompt checked) and p-video-2-pro-replace (768p) |
| V4/V5 live estimate, budget, ledger | estimate $0.12 = 4 s × $0.03; budget line "about $0.18 of $0.30 left"; over budget → flagged and `budget_exceeded`; ledger row committed |
| E11 spend guards | `TRAMELA_LIVE_ENGINES=pruna:p-video-replace@720p` refuses Pro and 1080p (`live_engine_not_enabled`); `TRAMELA_LIVE_MAX_PREDICTIONS=1` refuses a second submit and a retry (`prediction_limit_reached`), in tests and in the smoke |
| V6 failure mapping | blocked (categories shown), fail500 → `provider_failed`, input400 → `provider_input_rejected` (ledger released), lost output → `provider_output_lost`, timeout → `provider_timeout`, bad key → `provider_auth_failed` at upload with nothing committed |
| E3 never re-send | lost create → `provider_submit_unknown`, one create only; crash in `submitting` → `provider_submit_unknown` after restart, no create |
| E4 live retry re-approval | MCP/service: retry without or with the wrong `approved_total` refused; UI: confirmation with charge and budget left, checkbox required, Esc cancels; confirmed retry = exactly one new prediction |
| V8 restart while polling | resumes polling the **same** prediction ID, no new create |
| V11 recovery of an existing prediction | `recoverPrediction` re-attaches the prediction found at "Pruna" after `provider_submit_unknown`; result downloaded; still one create, one ledger row |
| V11 restart re-read | `live-surfaces.test.js` and smoke phase A: after restart, the UI content route and MCP `tramela_get_artifact` return the same asset ID and SHA-256, and fake Pruna records **zero** requests after the restart |
| **E11 QA: allowance ≠ money** | `live.test.js` "E11 QA" ×2, smoke phase C. With the approved-run settings, an `input400` rejection gives: exactly **1** create request, committed **$0.00** (ledger row `released`), `predictions_sent` **1**. A new submit and an approved retry are both refused with `prediction_limit_reached` (UI confirm blocked too), and there is **no second create**. An upload failure (3 × HTTP 500 at `/v1/files`) writes no ledger row and leaves `predictions_sent` 0; the approved retry then runs the one prediction to Ready. |
| **E12 / V10 QA: adapter hardening** | `live.test.js` "V10 QA" ×3. Hostile upstream text (`message`, `error`, `detail`, unsafe categories, odd phase) never reaches any table or view. Stored moderation = `{blocked: true, phase: null, categories: ["violence", "self_harm"], can_disable: false}`. Error copy is local. A status redirect becomes `provider_failed`, an off-origin `generation_url` becomes `provider_failed` (not fetched), and a delivery redirect becomes `provider_output_lost`. The "elsewhere" server receives **0** requests in all tests and all smoke phases. The client rejects a non-https base URL, a base URL with credentials, off-origin or credentialed targets, and a malformed prediction ID before sending. |
| V10 redaction | API key, Pruna file URLs and delivery URLs absent from the stored attempts, the generation view and server output |
| v0.1 O1–O12 | unchanged tests and smokes pass |

## 6. The one authorized live run (20 Dec 2026)

**Inputs:** a 7.5 s, 960×720 H.264/AAC MP4 with two people shown in alternating shots, and one reference portrait (WebP). Both were supplied by the founder as client material; the founder confirmed the rights for the footage and the likeness. Neither file is in the repo, GitHub or this document. Data dir outside the repo. Config exactly as in §6.1: budget $0.30, engines `pruna:p-video-replace@720p`, max predictions 1.

**Request:** replace the woman (figure A), keep the man (figure B), 720p, audio kept, plus the instruction "The clip cuts between two separate shots. Replace only the woman…". Estimate **$0.24** (8 billable s × $0.03), approved total "0.24".

| Time (UTC) | What happened |
| --- | --- |
| 21:16:51 | Attempt 1 submitted. Upload to `/v1/files` **succeeded at Pruna (HTTP 201)**, but Tramela rejected the reply: real file IDs contain a dot and Tramela's ID check allowed only `[A-Za-z0-9_-]`. Failed as `provider_upload_failed` **before any create request**: no ledger row, `predictions_sent` 0, $0.00. |
| — | Fix: ID check widened to allow dots (no leading dot, no `..`). Fake Pruna now issues dotted IDs. 33/33 tests passed. |
| 21:17:56 | Approved retry (`approved_total` 0.24). This was still the first and only create request, as the rework rules intend for an upload failure. |
| 21:17:58 | **Create request sent.** Prediction `sypmg1m8tdrmy0d2jn8rb82vdw`. Ledger row committed $0.24, `predictions_sent` 1 of 1. |
| 21:18:01 → 21:19:21 | Status `starting` → `processing` → **`succeeded`** (about 83 s). |
| 21:19:21 | **Pruna's `succeeded` reply had only `status` and `message: "Internal Server Error"`, and no `generation_url`.** Tramela (old code) reported this as an off-origin result and fetched nothing. |
| 21:20 → 21:23 | Six free status re-reads, 30 s apart: same reply every time. |
| 21:24:52 | With the fixes, `npm run recover -- gen_… sypmg1m8tdrmy0d2jn8rb82vdw` re-attached **the same prediction** (no create). One status read: still no link, so it is now `provider_output_lost` ("Do not resubmit; … recover this prediction by ID once the result is available"). |

**Outcome:**
- **Proven live:** the key works; upload, create, `Model` header, the `{input}` field names and async polling are accepted; the status values match the docs; the spend guards held (1 create, $0.24 committed, retries refused after that).
- **Not proven:** whether the swap looks right. **No output video exists locally**, so the restart/re-read check (browser and MCP read the same saved MP4) could not be done.
- **Next step, by the founder:** check prediction `sypmg1m8tdrmy0d2jn8rb82vdw` on the Pruna dashboard (status and charge) and ask Pruna support why the status reply says `succeeded` with `Internal Server Error` and no `generation_url`. If Pruna makes the result available, run `npm run recover -- gen_4zcujqcx2twpkzi7xgtj sypmg1m8tdrmy0d2jn8rb82vdw` (free; no new prediction). Then do the restart check. Pruna deletes files within about an hour, so the output may be gone, in which case a new prediction needs new authorization.

### 6.1 Steps used for the live run

**Preconditions:** P6 is settled (founder: keep refusing redirects; Pruna confirms `generation_url` serves the video directly). The founder asked to proceed to the live test on 20 Dec 2026; Travis's independent retest of PR #2 runs in parallel. Run on a machine with the Pruna key. Media and the key never go into the repo, GitHub or the conversation. The clip must be **≤ 10 s**; at $0.03/s, 10 s is exactly $0.30. The one allowed request is used even if Pruna rejects it, so check the clip (MP4/MOV, ≥ 1 s) and the reference before submitting.

```bash
export PRUNA_API_KEY=... TRAMELA_LIVE_BUDGET_USD=0.30 TRAMELA_LIVE_ENGINES=pruna:p-video-replace@720p TRAMELA_LIVE_MAX_PREDICTIONS=1
```

```bash
npm start
```

1. Before submitting, check that the startup log reads `LIVE Pruna enabled · budget $0.30 · committed $0.00 · engines pruna:p-video-replace@720p · max predictions 1`, and that the live details panel shows "Requests sent 0 of 1 allowed".
2. Upload the cleared clip and reference (UI Library or MCP), with the attestation. Choose **Pruna p-video-replace**, 720p, get the estimate, check it is ≤ $0.30, tick approval, submit once.
3. If the result is `provider_submit_unknown`, **do not retry**. Find the prediction on the Pruna dashboard and run `npm run recover -- GENERATION_ID PREDICTION_ID`.
4. When Ready: stop and restart `npm start`, then open the generation in the browser and call `tramela_get_artifact` over MCP. Confirm the same SHA-256 in both and no new Pruna activity.
5. Record here: prediction ID, timings, estimated cost, output SHA-256, and the cost shown on the Pruna dashboard. Do **not** record media, file or delivery URLs, or the key.

## 7. Unverified items and known limitations

- **Live API, partly verified (§6).** Pruna accepted the upload and create shapes and the input field names (`video`, `images`, `instruction_prompt`, `resolution`, `save_audio`, `ignore_audio`, `seed`) without complaint, and the status values matched. Still unverified live: `generation_url` and the delivery download (none was returned), the moderation object, and whether the instruction prompt targets the right person.
- **Pruna's "succeeded" without a link** is handled as `provider_output_lost` and can be recovered by ID; the cause is on Pruna's side and unexplained.
- **The key works** (live upload 201, create accepted).
- **Delivery redirects (P6, settled).** Tramela refuses every redirect (E12); per the founder, Pruna confirms `generation_url` serves the video directly. Not yet observed live.
- **Strict allowlists may hide new Pruna fields.** An unexpected status value is stored as `unknown` and polled until the timeout. Moderation categories outside `^[a-z][a-z0-9_]{0,39}$` are dropped, not shown.
- If Pruna ever returns a file `urls.get` off the configured API, Tramela substitutes the documented `/v1/files/{id}` path. That fallback is unverified against the live API.
- Fake Pruna returns the v0.1 mock output video (which has "MOCK OUTPUT" burned in) as its "result". That is expected and proves plumbing only.
- Uploaded clips have no poster image (no ffmpeg); a video icon stands in.
- The narrow (≤ 640 px) layout was not re-checked for the new composer sections.
- `prunaTimeoutMin` uses whole minutes; the timeout test runs 65 simulated seconds.
- In the composer, typing an instruction marks the estimate stale on blur, not on each keystroke. A click on Submit after typing blurs first, so the stale state applies before any submit.
- Committed spend is Tramela's estimate from list prices, not Pruna's invoice (E6); reconcile with the dashboard.
- Open decisions P2–P5 and OD1/OD4–OD6 are unchanged.
