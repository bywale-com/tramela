# Tramela v0.1: Evidence

**Packet:** v0.1 · **Status:** implementation handed off, **awaiting Travis's independent verification**. Not release-ready.

## 1. Branch and commits

| What | Value |
| --- | --- |
| Branch | `claude/compassionate-carson-4sebx3` |
| Docs checkpoint (gate) | `e1deb39c001643d13943efa7192744255e24daf4`, pushed and confirmed on the remote before any application code was written |
| Implementation | `617156cbb25a0d9b0e81126bc6fd4f57865437a8` |
| Build SHA (verified) | `8ed1a3af04ed1e30f567de74776baee94c742f3f` (implementation + a small CSS fix for narrow screens) |

## 2. Environment used for verification

Linux 6.18 (cloud container) · Node.js 22.23.5 · npm 10.9 · Chromium via Playwright 1.63.0 · `@modelcontextprotocol/sdk` 1.32.3 (server and client). Everything ran locally on `127.0.0.1`. **No live inference, no paid calls, no external media upload, no deployment, no account or subscription changes.**

## 3. Quick-start (as run from a clean clone)

Requires Node.js ≥ 22.13 (for the built-in `node:sqlite`).

```bash
git clone --branch claude/compassionate-carson-4sebx3 https://github.com/bywale-com/tramela && cd tramela
```

```bash
npm ci
```

```bash
npm start
```

- UI: <http://127.0.0.1:4317/>
- MCP (Streamable HTTP): `http://127.0.0.1:4317/mcp`
- Data: `./var/` (SQLite + object store, git-ignored). Fixtures are seeded automatically on start.

Other commands:

| Command | Purpose |
| --- | --- |
| `npm test` | Service tests plus real-transport integration tests (spawns its own servers on temp data dirs). |
| `npm run smoke:mcp` | Real MCP client against the running server (HTTP). Add `-- --stdio` to launch the stdio server instead. |
| `npm run smoke:browser` | Real Chromium against its own temp server, including a hard-kill restart. Add `-- --url http://127.0.0.1:4317` to drive a running server (no restart step). Needs Playwright with Chromium installed (resolved locally or from the global npm root). |
| `npm run mcp:stdio` | Stdio MCP server for clients that launch servers themselves. It shares `./var` with `npm start`. |
| `npm run reset` | Deletes `./var` (local data only). |

**Documented restart:** stop the server with Ctrl-C (SIGTERM/SIGINT), then run `npm start` again. A crash (SIGKILL) is also covered: in-flight generations resume once the old lease expires (5 s by default).

Tunables (environment): `TRAMELA_PORT` (4317), `TRAMELA_DATA_DIR`, `TRAMELA_QUOTE_TTL_SECONDS` (900), `TRAMELA_MOCK_QUEUE_MS` (1500), `TRAMELA_MOCK_RUN_MS` (4000), `TRAMELA_LEASE_MS` (5000).

### Connecting an MCP client (for independent verification)

Claude Code (HTTP):

```bash
claude mcp add --transport http tramela http://127.0.0.1:4317/mcp
```

Any client that launches stdio servers (JSON config; use absolute paths):

```json
{
  "mcpServers": {
    "tramela": {
      "command": "node",
      "args": ["--no-warnings=ExperimentalWarning", "/ABSOLUTE/PATH/tramela/src/surfaces/mcp/stdio.js"]
    }
  }
}
```

The stdio server uses `<repo>/var` whatever its working directory, so it shares history with `npm start` (PRD D11). Generations started from it show the client's name in the UI.

### Manual click-path (browser)

1. Open <http://127.0.0.1:4317/>. **Object Swap** opens. Motion Transfer and Prompt-to-Video appear under **Later** as disabled "Not in v0.1" items.
2. Choose **Two figures**. Set **Figure A → Replace**, pick **Ember**. Leave **Figure B → Preserve**.
3. **Get estimate** → the **MOCK ESTIMATE · no charge** block appears: `0.20 MOCK-USD`, `4 s × 0.05 / s`, provider `mock`, countdown.
4. Untick **Audio** → **Out of date**, submit disabled. Tick it again → current again. Reload the page → the form and estimate are restored.
5. **Approve & submit** → the generation page shows Queued → Running % → Ready. The video is captioned "Mock output: not a character replacement." Download links are below it, and the SHA-256 is in the details panel.
6. Ask your MCP client to quote and submit a swap. **History** shows it with **MCP · <client name>** without a reload. Ask the client to fetch the UI-made generation's artifact.
7. **Failure drill** source → submit → **Failed** `mock_provider_unavailable` → **Retry** → attempt 2 → Ready.
8. Stop the server (Ctrl-C), start it again, reload → everything is still there.

## 4. Automated tests (`npm test`, clean clone at `8ed1a3a`)

```
ok 1 - seed is idempotent and fixtures are verified
ok 2 - O1: quote returns a labelled mock estimate and creates no generation
ok 3 - validation rejects invalid mappings with field details
ok 4 - O2/O3/O11: explicit submit runs queued → running → ready with deterministic outputs and recorded origin
ok 5 - O6: expired, mismatched and wrongly approved submissions are rejected and create nothing
ok 6 - O7: duplicate submissions are safe across surfaces and keys
ok 7 - O8: failure drill fails attempt 1, retry recovers, duplicate retries are safe
ok 8 - access boundary: records in another workspace behave as missing
ok 9 - O10: records persist across restart and a running job resumes from its lease
ok 10 - O4/O11/O12: real MCP client over Streamable HTTP quotes, submits, polls and retrieves bytes
ok 11 - O5/O7: a UI submission is retrievable over MCP; UI double submit creates one generation
ok 12 - surface guards: CSRF header, Host header, range requests
ok 13 - O5/O8: stdio MCP process shares history and runs failure drill → retry → ready
ok 14 - O10: hard kill mid-run, restart, and the generation resumes to ready
# tests 14 · pass 14 · fail 0 · ~8 s
```

Tests 10–14 run the server as a child process and use the **official MCP SDK `Client`** over Streamable HTTP and stdio. MCP is never simulated through REST.

## 5. MCP smoke (`npm start` with default timings, then `npm run smoke:mcp`)

```
connected via http://127.0.0.1:4317/mcp as "tramela-smoke-http" → server {"name":"tramela","version":"0.1.0"}
tools: tramela_list_capabilities, tramela_list_assets, tramela_quote_object_swap, tramela_submit_generation, tramela_get_generation, tramela_list_generations, tramela_retry_generation, tramela_get_artifact
PASS  no tools for planned capabilities (O12)
PASS  capabilities: object_swap available, 2 planned (O12)
PASS  quote qt_…: 0.20 MOCK-USD (MOCK) (O1/O4)
PASS  changed request rejected: quote_mismatch (O6)
PASS  wrong approved total rejected: estimate_mismatch (O6)
PASS  submitted gen_…; resubmit deduplicated (O7)
PASS  origin recorded: mcp / tramela-smoke-http (O11)
PASS  generation reached ready (O4)
PASS  artifact bytes retrieved as embedded resource, sha256 9a214dea9453… matches (O4)
PASS  failure drill gen_… failed with mock_provider_unavailable (O8)
PASS  retry created attempt 2; second retry deduplicated (O8)
PASS  failure drill recovered: ready after 2 attempts (O8)
MCP smoke: all steps passed
```

- **Stdio, launched from `/`** (`node <repo>/scripts/smoke-mcp.mjs --stdio`): all steps passed. The stdio server reported data dir `<repo>/var`, i.e. the same history as the HTTP server.
- **After the browser run** (`npm run smoke:mcp` again): `INFO list_generations: 9 total, 2 from UI`, then `PASS UI-originated gen_… retrieved over MCP (O5)`.

## 6. Browser smoke

`npm run smoke:browser` (own server, clean clone at `8ed1a3a`), **22/22 passed**:

```
PASS  Motion Transfer and Prompt-to-Video shown only as disabled "Not in v0.1" items (O12)
PASS  Get estimate disabled until a figure is set to Replace
PASS  inline error: choose at least one figure to replace
PASS  inline error: pick a reference
PASS  mock estimate shown: "MOCK ESTIMATE · no charge 4 s × 0.05 / s · provider mock / mock-object-swap-v0 0.20 MOCK-USD Expires in 14:59…" (O1)
PASS  quoting created no generation (O1)
PASS  changing inputs marks estimate Out of date and disables submit (O6)
PASS  restoring the quoted inputs makes the estimate current again
PASS  draft form and current estimate restored after reload (O9)
PASS  UI showed queued → running → ready without manual refresh (O2)
PASS  double-click submit created exactly one generation (gen_…) (O7)
PASS  output video labelled mock; downloaded bytes sha256 9a214dea9453… match details panel (O3)
PASS  browser loaded the output video metadata (playable)
PASS  generation page shows Ready after reload (O9)
PASS  MCP-submitted gen_… appeared in History with origin "MCP · browser-smoke-mcp" without reload (O5/O11)
PASS  UI-submitted gen_… read over MCP with origin "ui" and same output hash (O5)
PASS  History filter MCP hides UI rows
PASS  failure drill shows Failed with mock_provider_unavailable (O8)
PASS  Retry ran attempt 2 to Ready (attempts: failed, succeeded) (O8)
PASS  connection-loss banner shown while the server is down
PASS  after hard kill + restart, gen_… resumed to Ready and all 4 generations persisted (O10)
PASS  no page errors in console
```

`npm run smoke:browser -- --url http://127.0.0.1:4317` against the `npm start` server: 20/20 passed (restart step skipped by design).

**Graceful restart of `npm start`** (SIGTERM, then `npm start`): `before: 9 generations, all ready` → `after: 9 generations, all ready`.

**Extra checks** (one-off Playwright script, server with `TRAMELA_QUOTE_TTL_SECONDS=3`):

- Arrow keys move the source radio selection.
- Focus moves to **Approve & submit** after an estimate.
- When the TTL elapses, the UI shows "Expired. Get a new estimate.", submit is disabled, and the button reads "Get new estimate".
- `\` toggles the details panel.
- At 900 px the details panel is an overlay: the toggle opens it with focus on Close, and Esc closes it with focus back on the toggle.
- At 640 px the navigation is icon-only, as designed.

Screenshots are written to `smoke-output/` (git-ignored, synthetic fixtures only) and are not committed.

## 7. Outcome → evidence matrix

| Outcome | Automated test | Smoke |
| --- | --- | --- |
| O1 Quote before submit | services #2 | browser (estimate, no generation), MCP |
| O2 Explicit submit, live states | services #4 | browser (queued → running → ready) |
| O3 Retrieve output (UI) | services #4, surfaces #10 | browser (playable, download hash = panel hash) |
| O4 Same flow over MCP | surfaces #10, #13 | MCP (HTTP + stdio) |
| O5 Cross-surface history | surfaces #10, #11, #13 | browser (MCP run in History, UI run via MCP), MCP (UI run retrieved) |
| O6 Stale approval rejected | services #5, surfaces #10 | browser (Out of date, Expired), MCP (mismatch, wrong total) |
| O7 Duplicate safety | services #6, surfaces #11 | browser (double-click → one), MCP (resubmit deduplicated) |
| O8 Failure and recovery | services #7, surfaces #13 | browser (Retry), MCP (retry + dedup) |
| O9 Refresh persistence | — | browser (draft + estimate, generation page) |
| O10 Restart persistence | services #9, surfaces #14 | browser (SIGKILL), manual SIGTERM count |
| O11 Initiating surface | services #4, surfaces #10, #13 | browser (MCP · client tag), MCP |
| O12 Future capabilities honest | surfaces #10 | browser (disabled items), MCP (no tools, planned) |

## 8. Unverified items and known limitations

**Not verified**

- **Independent verification by Travis** of both surfaces (required before release-ready).
- **Third-party MCP clients** (Claude Code, Claude Desktop, other assistants). Only the official SDK client was used. The config snippets above are untested in those apps.
- Browsers other than Chromium. Operating systems other than Linux.
- Screen-reader behaviour (the live region and labels exist but were not run through a screen reader). Colour contrast was not measured with a tool.
- The UI path where the server rejects an expired quote: the UI disables submit first, so this is only exercised at service level (`quote_expired`).

**Known limitations (by design in v0.1)**

- The mock output is the same template video for every request. It is **not** character replacement and says nothing about quality or fidelity.
- Local-only: binds `127.0.0.1`, has no authentication, and rejects other Host headers (so access over a LAN IP is refused). Real auth is PRD OD1.
- No uploads. Only the four synthetic CC0 fixtures can be used.
- Estimates are mock (`MOCK-USD`) and are not a pricing decision (OD6).
- Data is kept until `npm run reset`. No retention policy exists yet (OD4).
- Polling, not push. The UI's fastest update is 1 s.
- After a hard crash, an in-flight job waits up to one lease period (5 s) before another worker resumes it. The time-based mock may then complete immediately if its run time elapsed during the downtime (PRD D6).
