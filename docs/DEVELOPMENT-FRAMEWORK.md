# Tramela development framework

**What this is:** a detailed description of how Tramela has been built so far (v0.1 and v0.3, December 2026): who does what, how work moves from a brief to a release decision, the engineering patterns that make the work safe to verify, how paid live-provider work is controlled, and how the next phase (selective-replacement research) fits the same discipline.

**How it relates to other docs:**

- [`BUILD-PROCESS.md`](BUILD-PROCESS.md) is the short **operating manual**: roles, stage order, gate checklists, templates and GitHub conventions. It stays the rule book. This document explains the whole framework in more depth and adds what v0.3 taught us.
- Each version's requirements live in its packet: `docs/vX.Y/PRD.md`, `INTERACTION-DESIGN.md`, `DATA-MODEL.md`, `EVIDENCE.md`.
- `README.md` is founding context, not requirements.

Everything here is public-safe: no client identities, private media, credentials, billing records, provider job IDs or private links.

---

## Contents

1. [Principles](#1-principles)
2. [Roles and decision rights](#2-roles-and-decision-rights)
3. [The version packet lifecycle](#3-the-version-packet-lifecycle)
4. [The packet documents](#4-the-packet-documents)
5. [Engineering patterns](#5-engineering-patterns)
6. [Verification layers](#6-verification-layers)
7. [Paid and live provider protocol](#7-paid-and-live-provider-protocol)
8. [Provider adapter hardening](#8-provider-adapter-hardening)
9. [Review, rework and handoff loop](#9-review-rework-and-handoff-loop)
10. [Privacy and rights handling](#10-privacy-and-rights-handling)
11. [Branches, commits, PRs and versions](#11-branches-commits-prs-and-versions)
12. [Research mode](#12-research-mode)
13. [Lessons from v0.1 and v0.3](#13-lessons-from-v01-and-v03)
14. [Quick checklists](#14-quick-checklists)
15. [Glossary](#15-glossary)

---

## 1. Principles

These are the rules everything else follows from.

1. **Outcomes first.** Every version starts from observable outcomes ("given…, when…, then the UI shows… / the MCP tool returns…"), written so someone who never reads the code can check them.
2. **Docs before code.** The PRD, interaction design and data model are written, committed alone and **pushed** before implementation starts. A material scope change goes into the docs first (or into the same commit as the code that needs it).
3. **A decision made only in chat is not a decision.** Material decisions go in the packet's PRD § Decisions with a one-line reason. Open questions go in § Open decisions with what they block.
4. **One service layer, two equal surfaces.** The manual UI and the MCP tools call the same services. Neither surface gets a capability the other lacks unless the PRD says so.
5. **Verify first, then verify independently.** The implementer proves every outcome with tests and real smoke runs. A separate person (the PM) re-checks both surfaces before anything is called release-ready.
6. **Evidence over claims.** Results are recorded as exact commands and outputs in `EVIDENCE.md`. Anything not verified is listed as unverified, never left out.
7. **Nothing paid, irreversible or outward-facing happens without the founder.** Spend, accounts, access, legal or rights judgments, deploys, publishing and merges to `main` are founder decisions.
8. **Fail closed when money is at stake.** If the system can't tell whether a paid request happened, it assumes it might have and never silently repeats it.
9. **Reversible blockers are the implementer's job.** Fix, record the choice, carry on. Only stop for blockers that need access, spend, rights or a deploy.
10. **Public-safe by default.** The repository and its PRs are link-visible.

## 2. Roles and decision rights

| Role | Who | Owns | Never does |
| --- | --- | --- | --- |
| **Founder** | Wale | Outcomes and priorities. Access, accounts, spend, providers, legal terms, rights questions, release. | Needs to read code to judge an outcome. |
| **PM / project manager** | Travis | Scoping each packet, the build brief, acceptance criteria, checkpoints during the build, **independent QA** of both surfaces. | Self-certifies on the implementer's behalf. |
| **Implementation lead** | Claude (Claude Code) | Packet docs, building, testing, verifying first, evidence, pushing, draft PRs, PR descriptions, recording decisions. | Spends money, creates accounts, changes access, calls paid providers without a specific approval, deploys, merges, marks release-ready, attests rights on someone's behalf. |
| **Operating agents** | Dots, Travis (as agents) | Can operate Tramela through MCP, run smokes and notebooks, relay instructions. | Widen an approval beyond what the founder or PM wrote. |

**Decision rights:**

| Kind of decision | Who decides | What the implementer does |
| --- | --- | --- |
| Reversible, inside written scope | Implementer | Decide, record in PRD § Decisions, continue. |
| Changes scope, outcomes or the surface contract | PM accepts or rejects | Propose the change in the docs. |
| Costs money, touches access or accounts, has legal or rights consequences, or is outward-facing | Founder | Stop that line of work, report the exact blocker and the decision needed, continue anything independent. |

**Approvals are literal.** An approval covers exactly what it names. Example from v0.3: "ONE `p-video-replace` prediction at 720p, maximum US$0.30 before tax, no retry, top-up or different model." It did not cover a second prediction, another model, 1080p, or a larger budget that someone had merely suggested.

## 3. The version packet lifecycle

Each numbered version is a **packet** that moves through nine stages. A stage starts only when the previous gate is green.

| # | Stage | Owner | Gate to pass |
| --- | --- | --- | --- |
| 1 | **Brief** | PM or founder | Outcome, constraints and out-of-bounds written down. |
| 2 | **Packet docs** | Implementer | PRD, interaction design, data model drafted. |
| 3 | **Docs checkpoint** (hard gate) | Implementer | Docs-only commit **pushed**, and the remote confirmed to hold that SHA. A local commit does not pass. |
| 4 | **Implementation** | Implementer | Built strictly against the pushed docs. |
| 5 | **Self-verification** | Implementer | Tests and real smoke runs of both surfaces pass. |
| 6 | **Evidence** | Implementer | `EVIDENCE.md` has commands, results, the outcome → evidence matrix and unverified items. |
| 7 | **Handoff** | Implementer | Implementation commits pushed, draft PR open, handoff message sent. |
| 8 | **Independent verification** | PM | Findings returned, or both surfaces pass. |
| 9 | **Release decision** | Founder | Only now may a PR leave draft or merge. |

**Mid-build checkpoints.** The PM can stop the build at any point with a correction (v0.3's "correct PRD V11/P1 before any provider submission"). The implementer fixes the docs first, pushes, then carries on with the rest of the build where the correction allows.

**How v0.1 and v0.3 actually ran:**

| Packet | Docs checkpoint | Build | Evidence | Status |
| --- | --- | --- | --- | --- |
| v0.1: Object Swap end to end on a mock provider, UI and MCP | `e1deb39` | `617156c`, fix `8ed1a3a` | `d08a59c` | Draft PR #1, awaiting independent verification |
| v0.3: live Pruna Object Swap, stacked on v0.1 | `9d4797e`, PM correction `b97c0c3` | `e08345b` core, `0fa1f4e` surfaces, `299aff4` UI | `7e6fce0`, rework `90eca8e`, live-run fixes `04c55bf` | Draft PR #2; one authorized live run made, no output delivered |

## 4. The packet documents

Templates are in `BUILD-PROCESS.md` § 3. What each document is *for*:

### PRD.md: what must be true

- **Outcomes** come first, numbered (O1… in v0.1, V1… in v0.3), each an acceptance test.
- **Scope and non-goals** say what is deliberately left out and why, so absence isn't mistaken for a bug.
- **Modules** say which parts of the system change and who owns what.
- **UI / MCP contract** lists every operation, its inputs, outputs and error codes, for both surfaces.
- **Fixtures and failure cases** name the inputs and the failures deliberately exercised.
- **Delivery evidence** says how each outcome will be proved.
- **Decisions** (D1… in v0.1, E1… in v0.3) and **Open decisions** (P1…, OD1…) with what each blocks.

### INTERACTION-DESIGN.md: how it behaves

For every action: trigger, opening and closing, keyboard and focus, state transitions (loading, queued, running, ready, failed), feedback, motion and reduced motion, refresh, retry, empty and invalid states. Cross-cutting: polling, connection loss, accessibility, theming. Written before the UI so the UI can be tested against it.

### DATA-MODEL.md: what is stored and how it may change

Records vs media bytes, tables and constraints, storage keys, lifecycle, access boundaries, migrations, lineage, **state machines**, **idempotency rules**, **redaction rules** and test fixtures. In v0.3 it also holds the spend ledger rules, the allowance vs money split, and the provider origin and redirect rules.

### EVIDENCE.md: what was proven

Branch and SHAs, environment, clean-clone commands, results table, outcome → evidence matrix, and **unverified items and known limitations**. It is updated whenever the facts change: after QA rework, after a live run, after a fix. The PR description is kept in sync with it.

## 5. Engineering patterns

These patterns are what make a fast build safe to verify. They live in the code and are written into each packet's data model.

### 5.1 Shared services, thin surfaces

- One process serves the UI, `/api`, `/mcp` (Streamable HTTP) and a worker. `npm run mcp:stdio` serves stdio MCP against the same data directory.
- Services own all rules: workspace, assets, quotes, generations, events, spend. The HTTP routes and MCP tools only translate.
- Every write records its **origin** (`ui`, `mcp`, `system`) and client, so history shows who did what.

### 5.2 Quote → approval → generation

- The **quote** is the unit of approval. It carries the normalized request, its `request_hash`, an estimate and an expiry.
- Submit re-sends the full request. The server re-hashes it and refuses a mismatch, so a client can't approve one thing and run another.
- An **idempotency key** and the one-quote-one-generation rule make a double submit return the same generation.
- Live estimates come from the provider's published list price and are labelled as estimates.

### 5.3 Durable run state

- Generations have **attempts**. Each attempt has a state, a provider phase and a lease.
- Workers take **leases**, so two workers (HTTP and stdio) never run the same attempt, and a crashed worker's attempt is picked up after the lease expires.
- Everything that matters is in SQLite (WAL, `BEGIN IMMEDIATE` for money-relevant writes). A restart resumes from the database, not from memory.

### 5.4 Engines behind one boundary

- The **engine catalogue** lists every engine (mock, `pruna:p-video-replace`, `pruna:p-video-2-pro-replace`) with prices per resolution and whether it is enabled.
- Capabilities (Object Swap) normalize a request once. Engines only fulfil it.
- A new fulfilment route, such as a self-hosted pipeline, is added as another engine without changing the surfaces.

### 5.5 Mock and fake providers

- **Mock engine** (v0.1): free, time-based, deterministic, restart-safe, and visibly labelled MOCK everywhere. It exercises the whole product with no provider.
- **Fake provider** (v0.3, `test/fake-pruna.js`): a local server that imitates the real provider's API shape, with **markers** that force each failure (blocked, 500, hang on create, lost output, input rejection, hostile text, redirects, off-origin result, succeeded-without-link). A second "elsewhere" server stands in for every other origin and must receive zero requests.
- When the real provider behaves differently from the fake, **the fake is updated to match** (v0.3: dotted file IDs; "succeeded" with no result link).

### 5.6 Never re-send a paid request

- Tramela never automatically repeats a paid create.
- A create whose outcome is unknown (timeout, dropped connection, redirect, crash mid-submit) becomes `provider_submit_unknown`. It is never re-sent.
- A restart resumes polling the **same** provider job.
- An operator can **recover** an existing provider job by its ID (`npm run recover`). Recovery only re-reads status and downloads; it never uploads, creates or retries.
- A live retry is a new paid request and needs a fresh approval of the amount (`approved_total`), plus the spend checks.

### 5.7 Outputs are kept locally

Providers delete outputs quickly (Pruna: within about an hour), so results are downloaded straight away into Tramela's own storage. After a restart, the browser and MCP must read the same stored file with **no** provider request.

## 6. Verification layers

Each layer catches a different kind of mistake. A packet isn't handed off until all of them pass.

| Layer | What it is | Example |
| --- | --- | --- |
| **Service tests** | `node --test`, one fresh data directory per test, a manual clock | Quote/approval rules, idempotency, spend guards, every failure mapping |
| **Surface tests** | Real MCP SDK clients over HTTP and stdio; HTTP calls with real headers | `test/surfaces.test.js`, `test/live-surfaces.test.js` |
| **Browser smoke** | A real Chromium via Playwright, driving the UI as a person would | `npm run smoke:browser` (v0.1, 22 steps), `npm run smoke:live` (v0.3, 44 steps, three phases) |
| **MCP smoke** | A real MCP client against `npm start` and against stdio | `npm run smoke:mcp` |
| **Restart checks** | Kill and restart mid-run; re-read outputs after restart | Polling resumes the same job; same SHA-256 from UI and MCP after restart |
| **Network guard** | Tests pass a `fetch` that fails on any host but 127.0.0.1, then assert only 127.0.0.1 was seen | No test can reach a real provider or spend money |
| **Clean clone** | `git clone`, `npm ci`, run everything from scratch | Catches missing files and local-only state |
| **Regression of the regression** | Put the old bug back and confirm the new test fails | Done for the v0.3 allowance fix |
| **Independent QA** | The PM re-runs tests and smokes and probes for gaps | Found the allowance-vs-money bug in v0.3 |

Test environments get a **blank key and a zero budget** unless explicitly pointed at the fake, so live mode can't switch on by accident.

## 7. Paid and live provider protocol

This is the part v0.3 added. It applies to any request that can cost money.

### 7.1 Before any paid request

1. **Written approval** naming the model, resolution, number of requests, the cap before tax, and whether retries are allowed.
2. **Config pinned to the approval.** Three independent guards, all checked in one transaction just before the create call:
   - `TRAMELA_LIVE_BUDGET_USD`: money cap on estimated list cost.
   - `TRAMELA_LIVE_ENGINES`: `engine@resolution` allowlist (for example `pruna:p-video-replace@720p`). A budget alone would have let a 1080p run through.
   - `TRAMELA_LIVE_MAX_PREDICTIONS`: request cap.
3. **Startup log check:** the server prints the live config (`LIVE Pruna enabled · budget … · committed … · engines … · max predictions …`). Confirm it before submitting.
4. **Rights confirmed** by the person who holds them (see § 10).
5. **Inputs checked** against the provider's limits (format, length) so the one request isn't wasted on a rejection.
6. **Data directory outside the repo** for real media.
7. **Recovery path known:** if the create outcome is unknown, find the job on the provider's dashboard and recover it by ID. Never resubmit.

### 7.2 Allowance vs money

These are tracked separately (decision E11, from QA rework):

| Event | Money committed | Request allowance used |
| --- | --- | --- |
| Upload fails before any create | No | No |
| Create sent, provider definitively rejects the input | No (released) | **Yes** |
| Create sent, outcome unknown | Yes | Yes |
| Create sent, job runs (success or failure) | Yes | Yes |

The allowance never goes down. With a cap of 1, a rejected request can't be followed by a second one.

### 7.3 During and after

- Watch the run with **free** status reads only.
- If the provider reports something unexpected, stop, read the response **shape** (field names and types, not values), and fix Tramela. Don't send another paid request to find out.
- Record in `EVIDENCE.md`: timings, estimate, what happened at each step, what was proven and not proven, and the next step. Don't record media, file or delivery links, keys or job IDs in the repo.
- Reconcile with the provider's dashboard. Tramela's number is an estimate from list prices, not an invoice.
- Live tests of other models stay **NOT RUN** until separately authorized, and are marked that way.

### 7.4 Read-only checks

A PM or founder can ask for a read-only check of an existing job. That means: one status read, report only sanitized fields (status, whether a delivery link was present, whether an error was reported), and fetch through the recovery flow only if a result is actually available. No create, upload, retry or credential change.

## 8. Provider adapter hardening

Decision E12, made before the first live run. Every provider adapter should follow these rules:

- **Keep only allowlisted fields.** Status must be one of the known values (anything else becomes `unknown`). Status codes must be integers 100–599. Moderation categories must match a strict pattern, and are lower-cased, deduplicated and capped.
- **Write all error text locally.** Upstream free text is never stored, shown in the UI or returned over MCP, so a provider message can't inject markup or instructions.
- **Send the key only to the configured origin and path.** Base URLs must be https (http only for localhost tests) and contain no credentials. Unsafe targets are refused before sending.
- **Never follow redirects.** Requests use `redirect: 'manual'`, and any 3xx is an error mapped to the right failure for that step.
- **Validate IDs** before putting them in a URL path. A leading dot and `..` are refused.
- **Never fetch an off-origin result link.**

## 9. Review, rework and handoff loop

```
Implementer builds → self-verifies → EVIDENCE.md → draft PR + handoff
        ↑                                                  ↓
   rework commits ← findings list ← PM independent QA ←────┘
        ↓
   evidence + PR description updated → PM re-tests → founder release decision
```

- **Handoff message:** branch, docs SHA, build SHA, quick-start, smoke steps and results, unverified items, PR link.
- **QA findings** come back as a list. Release-blocking items are fixed in a rework commit with a regression test for each, then evidence and the PR description are updated.
- **The PR description always matches `EVIDENCE.md`.** When facts change (a live run, a fix), both are updated.
- **Safety-net check-ins:** after a handoff, a scheduled check of the PR (comments, CI, conflicts) runs about hourly. It acts on anything actionable and stops after three empty checks.
- **Chat vs docs:** chat is for coordination. Anything that changes scope, a decision or a fact goes into the docs.

## 10. Privacy and rights handling

- **Real media never enters the repo, GitHub or the docs.** It lives in a data directory outside the repo or in the gitignored `var/`.
- **Rights attestation is required for every upload** (UI, MCP and CLI), stored with the asset: the text, surface, client and time.
- **The implementer never attests on someone's behalf.** If the person supplying media hasn't confirmed they hold the rights for the footage and every likeness in it, work stops and they are asked.
- **Likeness gets extra care.** Placing a real person's face into other footage needs that person's consent and the right to use the footage. Context matters: footage that could embarrass the person raises the bar.
- **Shared sessions and PRs** carry only sanitized facts: status values, field presence, counts, timings, costs. Never URLs, keys, job IDs, logs or media.
- **AI-generated outputs are labelled** as such in the UI.

## 11. Branches, commits, PRs and versions

**Branches.** Never commit to `main`. One packet per branch. Packets can be **stacked**: v0.3's branch is based on v0.1's, and its draft PR targets the v0.1 branch so the diff stays readable.

**Commits.**

- The docs checkpoint is its own commit.
- Implementation follows in separate commits, grouped by layer (core, surfaces, UI).
- Evidence, rework and live-run fixes are their own commits.
- Messages say what changed and why. No secrets, data directories or media are ever committed.

**Pull requests.** Always open as **draft**, titled `Tramela vX.Y: <outcome>`. The body gives the status, what's in it, verification results, docs and open decisions. A PR leaves draft only after the PM's verification, and merges only on the founder's release decision.

**Versions** mark outcome milestones, not builds: v0.1 (one capability on a mock) → v0.3 (a real provider on one capability) → v0.6 → v0.9 → v1.0. A change that adds no observable outcome doesn't get a number. It's folded into the current packet or shipped as a `Hotfix:` PR (rules in `BUILD-PROCESS.md` § 5).

## 12. Research mode

The selective-replacement initiative (December 2026) asks a different kind of question: not "build these outcomes" but "can this be done well enough, cheaply enough?". It uses the same discipline, adapted for experiments.

**How it differs from a packet:**

| | Packet mode | Research mode |
| --- | --- | --- |
| Question | Does the product meet these outcomes? | Is this approach feasible at this quality and cost? |
| Unit of work | Outcome, test, evidence | Hypothesis, experiment, measurement |
| Where the code lives | The app | An isolated harness (`research/…`), not the app |
| Result | A release candidate | Adopt, revise or reject, with evidence |
| Spend | Usually none | Explicit, capped budget per research cycle |

**The mandate** (set by the founder): a publishable selective swap at or under the agreed cost band per **accepted** clip, counting failed attempts. Slower turnaround is acceptable; exceeding the cost band is not. "Publishable" means client zero would publish it, judged by human review against a short checklist.

**The loop:**

1. Establish a reproducible baseline on representative, rights-cleared clips.
2. Instrument every stage: timing, compute, actual spend, settings, artifacts.
3. Find the measured bottleneck or quality failure.
4. Research existing techniques and implementations before building anything new.
5. Write a specific, falsifiable hypothesis.
6. Change one thing, rerun the same inputs.
7. Compare quality and cost to the baseline; adopt, revise or reject.
8. Record configuration, provenance, results and limitations so another agent can reproduce it, including failures.

**Gates:** technical (client zero would publish it), economic (cost per usable output, including failures, under the band) and reproducibility (holds across several real clips, including cuts, occlusion and multiple people).

**Rules:**

- Rehearse for free first (CPU, mock steps, free notebook GPUs). Pay only for runs that are expected to work.
- No GPU rental, paid inference or fine-tuning without a bounded approval for the research cycle.
- Never silently retry paid work, change the quality bar, or hide a failed result.
- Measured proxies (pixels unchanged outside the mask, audio and timing intact, mask accuracy) support human review; they don't replace it.
- Check model licences and commercial terms before anything goes near production.

**Planned stages:**

| # | Stage | Cost |
| --- | --- | --- |
| 0 | Harness, benchmark clips, review checklist, baselines | Free |
| 1 | Composite test: track the target person, paste an existing supplier output back onto the original | Free |
| 2 | VACE quality test on a short shot (hosted endpoint or free notebook GPU) | Free to a few dollars |
| 3 | Real clips: chunking beyond about 5 s, cuts, frame rate, identity | Capped |
| 4 | Cost on rented GPU, then optimizations | Capped |
| 5 | Reproducibility across 3–5 clips, blind review | Capped |
| 6 | Integration as a Tramela engine | Small |

## 13. Lessons from v0.1 and v0.3

| What happened | Lesson | Now part of the framework |
| --- | --- | --- |
| A test showed a 1080p run would fit under the $0.30 budget | A money cap alone doesn't pin an approval | `engine@resolution` allowlist (§ 7.1) |
| QA found a rejected request released its allowance | Requests and money are different things | Allowance vs money split (§ 7.2) |
| Pruna's real file IDs contain a dot, which the fake didn't | A fake only proves what it imitates | Update the fake whenever reality differs (§ 5.5) |
| Pruna reported "succeeded" with an internal error and no result link | Provider success is not a delivered output | Succeeded-without-link is a recoverable lost output; recover by ID, never resubmit (§ 5.6) |
| The first error message for that case was misleading ("outside the configured API") | Error copy must describe what actually happened | Distinct local message per failure (§ 8) |
| The upload failure happened before the create | Failing before money moves is cheap | Validate everything possible before the paid step (§ 7.1) |
| The PM's correction arrived mid-build | Checkpoints work only if docs change first | Fix docs, push, then continue (§ 3) |
| Media arrived in a shared session without a rights statement | Rights can't be assumed or attested by the implementer | Stop and ask; never attest on someone's behalf (§ 10) |
| One live run went through every guard as designed | The guards are worth their complexity | Keep all three guards for any paid work |

## 14. Quick checklists

**Before writing code**

- [ ] Brief received and understood
- [ ] PRD (Outcomes first), interaction design and data model written
- [ ] Docs-only commit pushed and confirmed on the remote

**Before handoff**

- [ ] Every outcome has a test or smoke step, named in `EVIDENCE.md`
- [ ] Tests pass from a clean clone
- [ ] Real-browser and real-MCP smokes pass
- [ ] Restart and refresh behaviour exercised
- [ ] Unverified items listed
- [ ] Draft PR open, description matches the evidence

**Before any paid request**

- [ ] Written approval: model, resolution, count, cap, retry rule
- [ ] Config pinned to it; startup log checked
- [ ] Rights confirmed by the holder
- [ ] Inputs within provider limits
- [ ] Real media outside the repo
- [ ] Recovery path known

**After any paid request**

- [ ] Status watched with free reads only
- [ ] No resubmission on unknown or odd results
- [ ] Evidence and PR description updated, sanitized
- [ ] Dashboard reconciliation requested from the founder

## 15. Glossary

| Term | Meaning |
| --- | --- |
| **Packet** | One numbered version's docs and work: `docs/vX.Y/` plus its branch and PR |
| **Docs checkpoint** | The hard gate where the packet docs are pushed before any code |
| **Outcome** | An observable acceptance test in the PRD (O1…, V1…) |
| **Quote** | A priced, hashed, expiring request; the unit of approval |
| **Attempt** | One try at fulfilling a generation; retries add attempts |
| **Lease** | A worker's time-limited claim on an attempt |
| **Engine** | A fulfilment route in the catalogue (mock, a provider model, later a self-hosted pipeline) |
| **Fake provider** | A local imitation of a provider's API used for testing |
| **Allowance** | The number of paid create requests permitted; never goes down |
| **Committed spend** | Estimated money for attempts that may have been charged |
| **Recovery** | Re-attaching an existing provider job by ID to read and download it; never creates |
| **`provider_submit_unknown`** | A create whose outcome is unknown; never re-sent |
| **`provider_output_lost`** | A job that ran but whose output couldn't be fetched; recoverable by ID |
| **Evidence** | `EVIDENCE.md`: commands, results and unverified items |
| **Research mode** | The hypothesis-driven, budget-capped experiment loop (§ 12) |
