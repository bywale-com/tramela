# Tramela v0.3: Evidence

**Packet:** v0.3 · Branch `claude/tramela-v0.3`, stacked on v0.1 (`claude/compassionate-carson-4sebx3`) · Status: **implementation verified against fake Pruna; the one authorized live run has NOT been made.** Not ready for release until Travis independently checks both surfaces.

## 1. Branch and commits

| SHA | What |
| --- | --- |
| `9d4797e` | Docs gate: PRD, interaction design, data model (pushed and verified before any code) |
| `b97c0c3` | PM checkpoint: V11 / P1 corrected to the single approved run; decision E11 (three spend guards) |
| `e08345b` | Core: Pruna adapter, live worker path, spend ledger, uploads, fake Pruna, live tests |
| `0fa1f4e` | Surfaces: upload route and MCP tool, live engines in MCP, retry approval, `import` and `recover` CLIs, end-to-end restart test |
| `299aff4` | UI: uploads, engine selector, live estimate and approval, live run states, retry confirmation; `smoke:live` |

## 2. What is and isn't authorized

- **Approved (PM checkpoint, 20 Dec 2026):** one Pruna `p-video-replace` prediction at 720p, at most US$0.30 before tax. No retry, top-up or other model. The earlier $10 suggestion is not approved.
- **Status:** **no request has been sent to the real Pruna API by this build.** The only call to Pruna from this session was earlier: a free status lookup on a made-up prediction ID. It returned 404 and verified nothing about the key.
- **`p-video-2-pro-replace` live test: NOT RUN.** It needs separate authorization. Both engines are proved against fake Pruna only.
- The container used for this work has no `PRUNA_API_KEY` or `TRAMELA_LIVE_BUDGET_USD` set, so live mode cannot turn on by accident.

## 3. Environment

Node v22.23.5 · Linux cloud container · Chromium via Playwright (pre-installed) · no ffmpeg needed at runtime. `package.json` now requires Node ≥ 22.21 (for `--use-env-proxy`, which `start`, `mcp:stdio` and `recover` pass so that Node's fetch follows `HTTPS_PROXY` where one is configured).

## 4. Verification from a clean clone at `299aff4`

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
| `npm test` (27 tests: 14 v0.1 regression, 12 live service tests, 1 live end-to-end over HTTP + MCP with restart) | **27 / 27 pass** |
| `npm run smoke:live` (Chromium + MCP, fake Pruna, two phases) | **37 / 37 steps pass** |
| `npm run smoke:browser` (v0.1 browser regression) | **22 / 22 steps pass** |
| `npm run smoke:mcp` against `npm start` (HTTP), and `-- --stdio` | **all steps pass**, both transports (run from the working tree at `299aff4`) |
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
| V9 redaction | API key, Pruna file URLs and delivery URLs absent from the stored attempts, the generation view and server output |
| v0.1 O1–O12 | unchanged tests and smokes pass |

## 6. Steps for the one authorized live run (not yet done)

Run on a machine with the Pruna key. Media and the key never go into the repo, GitHub or the conversation. The clip must be **≤ 10 s**; at $0.03/s, 10 s is exactly $0.30.

```bash
export PRUNA_API_KEY=... TRAMELA_LIVE_BUDGET_USD=0.30 TRAMELA_LIVE_ENGINES=pruna:p-video-replace@720p TRAMELA_LIVE_MAX_PREDICTIONS=1
```

```bash
npm start
```

1. Before submitting, check that the startup log reads `LIVE Pruna enabled · budget $0.30 · committed $0.00 · engines pruna:p-video-replace@720p · max predictions 1`.
2. Upload the cleared clip and reference (UI Library or MCP), with the attestation. Choose **Pruna p-video-replace**, 720p, get the estimate, check it is ≤ $0.30, tick approval, submit once.
3. If the result is `provider_submit_unknown`, **do not retry**. Find the prediction on the Pruna dashboard and run `npm run recover -- GENERATION_ID PREDICTION_ID`.
4. When Ready: stop and restart `npm start`, then open the generation in the browser and call `tramela_get_artifact` over MCP. Confirm the same SHA-256 in both and no new Pruna activity.
5. Record here: prediction ID, timings, estimated cost, output SHA-256, and the cost shown on the Pruna dashboard. Do **not** record media, file or delivery URLs, or the key.

## 7. Unverified items and known limitations

- **No real Pruna call.** The request and response shapes follow docs.api.pruna.ai as read on 20 Dec 2026. Field names (`images`, `instruction_prompt`, `save_audio`, `ignore_audio`, `seed`, `generation_url`, the moderation object) are unverified against the live API until the authorized run.
- **The key is unverified.** The earlier 404 check could not tell a valid key from an invalid one.
- Fake Pruna returns the v0.1 mock output video (which has "MOCK OUTPUT" burned in) as its "result". That is expected and proves plumbing only.
- Uploaded clips have no poster image (no ffmpeg); a video icon stands in.
- The narrow (≤ 640 px) layout was not re-checked for the new composer sections.
- `prunaTimeoutMin` uses whole minutes; the timeout test runs 65 simulated seconds.
- In the composer, typing an instruction marks the estimate stale on blur, not on each keystroke. A click on Submit after typing blurs first, so the stale state applies before any submit.
- Committed spend is Tramela's estimate from list prices, not Pruna's invoice (E6); reconcile with the dashboard.
- Open decisions P2–P5 and OD1/OD4–OD6 are unchanged.
