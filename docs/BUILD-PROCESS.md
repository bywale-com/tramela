# Tramela build process

This is the standing operating manual for how Tramela is scoped, built, verified and released. It applies to every version packet (v0.1, v0.3, …) unless a packet's PRD records an explicit, reasoned exception.

[`DEVELOPMENT-FRAMEWORK.md`](DEVELOPMENT-FRAMEWORK.md) explains the whole framework in more depth, including the paid live-provider protocol and research mode added after v0.3.

`README.md` is founding context. It is not a requirements document. Requirements live in a version packet under `docs/vX.Y/`.

Everything in this repository and its pull requests is link-visible. Write only public-safe material: no client identities, private screenshots or media, credentials, billing records, or links that contain secrets.

---

## 1. Roles and ownership

| Role | Who | Owns | Does not |
| --- | --- | --- | --- |
| **Founder** | Wale | Outcomes and priorities. Decisions about access, accounts, spend, subscriptions, providers, legal terms and release. | Need to read code to judge whether an outcome is met. |
| **Product / project manager** | Travis | Scoping each packet, the build brief, acceptance criteria, and **independent verification** of every surface (browser UI and MCP) before anything is called release-ready. | Self-certify the build on the implementer's behalf. |
| **Implementation lead** | Claude (Claude Code) | Writing the packet docs, building, testing, **verifying first**, recording evidence, pushing, and opening the draft PR. Working through reversible blockers and writing down the decisions made along the way. | Spend money, create accounts or subscriptions, change access, call paid or live providers, deploy, merge to `main`, or mark a build release-ready. |

Decision rights, in short:

- **Reversible, inside the written scope:** the implementation lead decides, records the decision in the packet (PRD § Decisions), and carries on.
- **Changes scope, outcomes or the contract between surfaces:** the implementation lead proposes the change in the docs, and Travis accepts or rejects it.
- **Irreversible, costs money, touches access or accounts, has legal or rights consequences, or is outward-facing (deploy, publish, merge to `main`):** the founder decides. The implementation lead stops and reports.

## 2. Stage order

Each version packet moves through these stages in order. A stage starts only when the previous gate is green.

1. **Brief.** Travis, or the founder, writes the build brief: outcome, constraints, what is out of bounds.
2. **Packet docs.** The implementation lead writes `docs/vX.Y/PRD.md`, `INTERACTION-DESIGN.md` and `DATA-MODEL.md`, plus updates to this manual if the process itself changes.
3. **Docs checkpoint (hard gate).** The docs are committed alone and **pushed**, and the remote branch is confirmed to contain that commit SHA. A local commit does not pass the gate. If the push fails, the implementation lead stops and reports the exact blocker.
4. **Implementation.** Built strictly against the pushed docs. Any material change to scope is made in the docs first, or in the same commit as the code that needs it, and is called out in the handoff.
5. **Self-verification.** Automated tests, plus real smoke runs of each surface (a real browser; a real MCP client), by the implementation lead.
6. **Evidence.** `docs/vX.Y/EVIDENCE.md` records the exact commands, results and anything unverified.
7. **Handoff.** The implementation commits are pushed separately from the docs commit, and a draft PR is opened (or the branch is reported if a PR cannot be opened without new access). The handoff message gives the branch, docs SHA, build SHA, quick-start, smoke steps and results, and what is unverified.
8. **Independent verification.** Travis checks both surfaces against the PRD Outcomes. Findings come back as review comments or a findings list.
9. **Release decision.** The founder decides. Only then may the PR leave draft or merge.

### Gate checklist

**Docs checkpoint (stage 3)**

- [ ] PRD's first substantive heading is **Outcomes**, written as observable acceptance tests.
- [ ] PRD covers scope and non-goals, modules, the UI/MCP contract, fixtures and failure cases, delivery evidence, and open decisions.
- [ ] Interaction design covers every in-scope action: trigger, open/close and timing, keyboard and focus, state transitions, feedback, motion and reduced motion, refresh, retry, empty and invalid states.
- [ ] Data model maps every record, field, constraint, owner, storage key, lifecycle, access boundary, migration, lineage, state transition, idempotency rule and redaction rule. It separates record metadata from media bytes and lists the test fixtures.
- [ ] Nothing in the docs is private: no client identity, credentials, private media or secret links.
- [ ] A docs-only commit is pushed, and `git ls-remote` (or the GitHub API) shows that SHA on the remote branch.

**Handoff (stage 7)**

- [ ] Every PRD Outcome has a matching automated test or a scripted smoke step, and the evidence file says which.
- [ ] Tests pass from a clean checkout using the documented quick-start.
- [ ] The browser smoke ran in a real browser. The MCP smoke ran with a real MCP client over a real MCP transport.
- [ ] Persistence across refresh and across a documented restart has been exercised.
- [ ] Anything not verified is listed as unverified, not omitted.
- [ ] Implementation commit(s) are pushed. A draft PR is open, or the branch is reported.
- [ ] No live inference, paid calls, external media uploads, deployment, or account or subscription changes happened.

## 3. Document templates

Each packet lives in `docs/vX.Y/`. Section outlines follow. Sections may say "Not applicable in this version" but should not be deleted silently.

### PRD.md

1. **Outcomes:** numbered acceptance tests, each observable by someone with no access to the code ("Given…, when…, then the UI shows… / the MCP tool returns…").
2. **Scope and non-goals:** what is in, and what is explicitly out and why.
3. **Modules and submodules:** the parts of the system this version touches, and what each owns.
4. **UI / MCP contract:** the operations both surfaces expose, with inputs, outputs and error codes, and the rule that both go through the same services.
5. **Fixtures and failure cases:** the test inputs, and the failures deliberately exercised.
6. **Delivery evidence:** what will prove each outcome, and where it gets recorded.
7. **Decisions:** what was decided during scoping or build, with a one-line reason.
8. **Open decisions:** what still needs the founder or Travis, and what it blocks.

### INTERACTION-DESIGN.md

1. Shell and layout (regions, what lives where).
2. Visual direction (the constraints that govern it, not a moodboard).
3. Per action: trigger · opening/closing and timing · keyboard and focus · state transitions (loading / queued / running / ready / failure) · visible feedback · motion and reduced motion · refresh behaviour · retry · empty states · invalid states.
4. Cross-cutting: polling and connection loss, accessibility, theming.

### DATA-MODEL.md

1. Storage overview: record store vs object (byte) store.
2. Tables or collections: fields, types, constraints, owner.
3. Object storage keys and their local equivalent.
4. Lifecycle and retention.
5. Access boundaries (workspace scoping, surfaces).
6. Migrations.
7. Lineage (jobs ↔ inputs ↔ outputs).
8. State machines.
9. Idempotency and duplicate safety.
10. Redaction.
11. Test fixtures.

### EVIDENCE.md (written at handoff)

1. Branch, docs SHA, build SHA.
2. Environment (OS, runtime versions).
3. Quick-start as actually run.
4. Automated test command and summarized output.
5. Browser smoke steps and results.
6. MCP smoke steps and results (client, transport, tool calls).
7. Outcome → evidence matrix.
8. Unverified items and known limitations.

## 4. Version cadence

Version numbers mark **outcome milestones**. They are not a count of builds, and they are never padded.

- Early checkpoints may jump: **v0.1 → v0.3 → v0.6 → v0.9 → v1.0**. Each jump should correspond to a meaningfully larger outcome, for example: one capability end to end on a mock → real provider on one capability → all three capabilities → production readiness.
- Later, minor (v1.1) and nested (v1.1.1) increments are used when the outcome warrants a packet but not a milestone.
- A version that would add no new observable outcome does not get a number. Fold the work into the current packet or use a hotfix.
- Every numbered version has its own `docs/vX.Y/` packet.

## 5. Hotfix vs new packet

Use a **Hotfix-titled PR** (`Hotfix: <what>`) instead of a new packet when **all** of these hold:

- it corrects behaviour so that it matches an already-accepted packet (a bug, a regression, a broken quick-start, a doc error);
- it adds no new outcome, surface, capability, provider, table or MCP tool;
- it needs no founder decision (no spend, access, legal or deploy change).

A hotfix PR names the packet and outcome it restores, includes a test that would have caught the issue (where practical), and updates that packet's EVIDENCE.md. Anything that fails one of these tests is a new packet, or an amendment to the current packet's docs that Travis must accept.

## 6. GitHub conventions

**Branches**

- Never commit or push directly to `main`. Never merge to `main` without the founder's release decision.
- Work happens on the branch assigned to the session (for example `claude/<name>`) or on a dedicated `vX.Y` branch. One packet per branch.

**Commits**

- The docs checkpoint is its own commit, containing docs only: `docs(v0.1): build process, PRD, interaction design, data model`.
- Implementation is pushed in separate commits after the checkpoint: `feat(v0.1): …`, `test(v0.1): …`, `fix(v0.1): …`, `docs(v0.1): evidence`.
- Messages say what changed and why, in the imperative mood.
- No secrets, generated data directories, real media or private screenshots are ever committed. `.gitignore` covers local data stores.

**Pull requests**

- Open as a **draft**, titled `Tramela vX.Y: <outcome>`.
- The body lists outcomes with their evidence, the quick-start, what is unverified, and links to the packet docs.
- A PR leaves draft only after Travis's independent verification, and merges only on the founder's release decision.

**Evidence**

- Evidence is text in `EVIDENCE.md` (commands and outputs). Screenshots are used only if they show synthetic fixtures alone, and they are not required. Private screenshots are never committed.

## 7. Decisions, blockers and reporting

**Decisions.** Every material decision made during scoping or build is recorded in the packet's PRD § Decisions with a one-line reason. A decision made only in chat is not a decision.

**Blockers.**

- *Reversible and inside scope* (missing dependency, test flake, design ambiguity): resolve it, record the choice, carry on.
- *Needs access, spend, an account, a legal or rights judgment, or a deploy:* stop that line of work, record the blocker in PRD § Open decisions, and report it with the exact error and what would unblock it. Continue with any other work that does not depend on it.
- *Gate failure* (for example the docs push fails): stop and report. Do not proceed past a gate silently.

**What gets reported**

- At the docs checkpoint: branch, docs SHA, and confirmation that the remote holds it.
- At handoff: branch, docs SHA, build SHA, exact quick-start, browser and MCP smoke steps and results, anything unverified, and the draft PR link or branch.
- At any stop: the exact blocker, what was tried, and the decision needed and from whom.
