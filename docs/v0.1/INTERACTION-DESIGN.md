# Tramela v0.1: Interaction design

**Packet:** v0.1 · Companion to [`PRD.md`](./PRD.md) and [`DATA-MODEL.md`](./DATA-MODEL.md)

This document specifies **mechanics**: what triggers what, what the user sees in each state, and how keyboard, focus, motion, refresh and failure behave. Visual direction is given as constraints, not a moodboard.

---

## 1. Shell and layout

A quiet three-region work shell, in the manner of a coding tool. It is **not a chat**.

```
┌────────────┬──────────────────────────────────────────┬──────────────────┐
│ Tramela    │  <View title>                    [Theme] │ Details        ⟩ │
│            │──────────────────────────────────────────│──────────────────│
│ + Object   │                                          │ contextual       │
│   Swap     │   work area (one column, max ~760px)     │ metadata for the │
│ ◷ History  │                                          │ current          │
│ ▤ Library  │                                          │ selection        │
│            │                                          │                  │
│ Later      │                                          │                  │
│ ◌ Motion   │                                          │                  │
│   Transfer │                                          │                  │
│ ◌ Prompt-  │                                          │                  │
│   to-Video │                                          │                  │
│            │                                          │                  │
│ ● Mock     │                                          │                  │
│   provider │                                          │                  │
└────────────┴──────────────────────────────────────────┴──────────────────┘
   ~208px                    flexible                         ~320px
```

- **Navigation (left, ~208 px):** product name, three working destinations (Object Swap, History, Library), a muted **Later** group with Motion Transfer and Prompt-to-Video as disabled items carrying a "Not in v0.1" hint, and a footer status line "Mock provider · local workspace".
- **Work area (center):** one column, max width ~760 px, left-aligned in the remaining space. A view title in 15 px semibold, not a hero heading.
- **Details panel (right, ~320 px):** metadata for the current selection: IDs, origin, hashes, estimate snapshot, timestamps. It can be collapsed with the `⟩` button or with `\`. The collapsed state persists in `localStorage`.
- **Narrow widths (< 1000 px):** the details panel becomes an overlay sheet opened from a "Details" button. Below 720 px the navigation collapses to icons only.

## 2. Visual direction (constraints)

- **Type:** Inter (served locally), 13–14 px body, 12 px meta, 15 px view titles. No headings larger than 18 px.
- **Colour:** warm neutrals for both light and dark (paper-like off-white / deep warm charcoal). Colour is used **only** for actions and status:
  - terracotta (`#c4623f`-ish) for the primary action and focus accents, used sparingly (at most one primary action visible per view);
  - status: queued = neutral, running = blue-grey, ready = green, failed = red, mock = amber outline tag.
- **Structure:** 1 px hairline dividers. No card grids, no gradients, no glass or blur, no drop shadows beyond a 1 px border on popovers.
- **Icons:** 16 px outline, 1.5 px stroke, consistent family, always paired with a text label in navigation.
- **Theme:** System / Light / Dark switch in the work-area header. Persisted in `localStorage`. Defaults to System (`prefers-color-scheme`).

## 3. Global mechanics

| Topic | Behaviour |
| --- | --- |
| **Routing** | Hash routes: `#/swap`, `#/history`, `#/generations/<id>`, `#/library`. Default `#/swap`. Back and Forward work. |
| **Focus on route change** | Focus moves to the view title (`h1[tabindex=-1]`) and the document title updates (`<View> · Tramela`). |
| **Live updates** | Polling, not sockets. A generation that is queued or running is polled every **1000 ms**. History polls every **3000 ms** while visible and while any row is active, otherwise every 10 s. Polling pauses while `document.hidden` and resumes immediately on return. |
| **Connection loss** | After the first failed poll, a thin banner appears above the work area: "Can't reach Tramela. Retrying in Ns…", with backoff 1→2→4→8→10 s (capped). It is removed on the first success, and the view refreshes. Actions that write data are disabled while the banner shows. |
| **Announcements** | One `aria-live="polite"` region announces state changes ("Generation gen_… is ready"). Errors use `role="alert"`. |
| **Keyboard** | All controls reachable by Tab in visual order. Visible 2 px terracotta focus ring (`:focus-visible`). `\` toggles the details panel. `Esc` closes the narrow-screen details sheet and returns focus to its opener. **No keyboard shortcut submits a generation.** |
| **Motion** | Only: 120 ms opacity/colour transitions, a determinate progress bar width transition (300 ms linear), and an indeterminate shimmer on the queued bar. Under `prefers-reduced-motion: reduce`, all transitions are 0 ms and the shimmer becomes a static striped bar. |
| **Mock labelling** | Every estimate, output and the nav footer carries an amber-outlined **MOCK** tag. Output players carry the caption "Mock output: not a character replacement." |
| **Times** | Relative ("12 s ago") with the absolute ISO time in a `title` tooltip and in the details panel. |

## 4. Actions

Each action lists: **Trigger · Open/close & timing · Keyboard & focus · States · Feedback · Motion · Refresh · Retry · Empty · Invalid.**

### 4.1 Source selection

- **Trigger:** Object Swap view → section "1 · Source footage". A radio list of source fixtures, each row showing a poster thumbnail (64×36), label, duration, figure count and a "Synthetic fixture" tag.
- **Open/close:** always visible inline. Choosing a source expands section 2 (Figures) immediately (no animation under reduced motion, otherwise a 120 ms fade).
- **Keyboard & focus:** a standard radio group. Arrow keys move the selection, and Tab leaves the group. Selecting doesn't move focus.
- **States:** *loading* (skeleton rows for ≤ 3 items while `/api/assets` loads), *loaded*, *error* (inline "Couldn't load fixtures" + Retry link).
- **Feedback:** the selected row gets a terracotta left rule and a filled radio. The details panel shows the source's ID, SHA-256, duration and figures.
- **Refresh:** the selection is stored in the draft (§ 4.5) and restored on reload. If the stored source no longer exists, the draft is cleared and a notice reads "Saved draft referred to a missing asset and was cleared."
- **Retry:** the Retry link re-requests the asset list.
- **Empty:** "No source fixtures found. Run `npm run seed`." (development state only).
- **Invalid:** not applicable (only valid fixtures are listed).

### 4.2 Replace vs preserve mapping (and reference selection)

- **Trigger:** section "2 · Figures", one row per figure in the source (for example "Figure A · left", "Figure B · right").
- **Controls per row:** a two-option segmented control, **Replace | Preserve** (default **Preserve**). When Replace is chosen, a **Reference** select appears inline, listing reference fixtures (thumbnail + label), with no default.
- **Section "3 · Keep from original":** checkboxes for Background, Lighting, Camera motion, Audio (all checked by default). These are the preservation instructions sent with the request.
- **Section "4 · Output":** Resolution `720p` (the only option) and Aspect `Match source` (the only option), shown as read-only selects with the hint "More options arrive with real providers."
- **Keyboard & focus:** the segmented control is a radio group (arrows switch options). When Replace is chosen, focus stays on the control and the Reference select appears next in tab order.
- **States/feedback:** a mapping summary line under the section updates live, for example: "Replace Figure A with Ember · Preserve Figure B".
- **Invalid (blocks Get estimate, shown inline under the row, red text, `aria-describedby`):**
  - no figure set to Replace → "Choose at least one figure to replace."
  - Replace with no reference → "Pick a reference for Figure A."
- **Refresh:** all mapping and preservation choices persist in the draft.
- **Empty:** not applicable (fixtures always declare figures).

### 4.3 Quote (Get estimate)

- **Trigger:** the **Get estimate** button (secondary style) in the sticky footer bar of the composer. Enabled when the form is valid and no estimate request is in flight.
- **Timing:** on click, the button shows "Estimating…" with a 12 px spinner and is disabled. The typical response is under 100 ms. The spinner shows only after 150 ms, to avoid flicker.
- **Result:** an **Estimate block** replaces the footer hint:
  - **MOCK ESTIMATE · no charge** tag, the total (`0.20 MOCK-USD`), the breakdown ("4 s × 0.05 / s"), provider `mock` / model `mock-object-swap-v0`, and "Expires in 14:59" (a live countdown, updated every second).
  - the details panel shows the quote ID and request hash.
- **Keyboard & focus:** after success, focus moves to the **Approve & submit** button, and the estimate is announced via the live region.
- **Staleness (client-side mirror of the server rule):**
  - Any edit to sections 1–4 after quoting marks the block **Out of date: inputs changed since this estimate** (the amount is struck through), disables submit and relabels the secondary button **Re-estimate**.
  - When the countdown reaches 0 → **Expired**, submit is disabled and the button reads **Get new estimate**.
- **Failure:** server errors render inline under the footer with their code (for example `validation_failed: mappings[0].reference_asset_id`). The button re-enables.
- **Refresh:** the quote ID is stored in the draft. On reload the UI fetches `GET /api/quotes/:id`. If it is still open and matches the restored form, the block is restored with the remaining countdown. If it has been consumed, the UI links to its generation ("Already submitted → gen_…"). If it has expired, it shows Expired.

### 4.4 Approval and submit

- **Trigger:** the **Approve & submit** button (terracotta, the only primary button in the view). It is enabled only while the estimate is *current* (not out of date, not expired, not consumed).
- **What is sent:** `quote_id`, the full current request, `approved_total` (exactly as displayed), and an `idempotency_key` generated per quote when the quote arrives (so a double click or a resend uses the same key).
- **Timing:** on click the button disables immediately and reads "Submitting…". A second click is ignored, and the server dedupes as well.
- **Success:** the draft is cleared, the route changes to `#/generations/<id>`, focus goes to that view's title, and the live region announces "Submitted. Queued."
- **Rejections:** shown inline under the estimate with a short sentence and the code:
  - `quote_expired` → "This estimate expired. Get a new one." → the block shows Expired.
  - `quote_mismatch` → "Inputs no longer match the estimate. Re-estimate." → the block shows Out of date.
  - `estimate_mismatch` → "The approved amount doesn't match the estimate. Re-estimate."
  - `deduplicated: true` (a success variant) → navigates to the existing generation and shows a toast-free inline note on the detail page: "This estimate was already submitted. Showing the existing generation."

### 4.5 Draft persistence

- The composer state (source, mappings, preserve, output, quote ID, idempotency key) is saved to `sessionStorage['tramela.draft.v1']` on every change (debounced 200 ms).
- It is restored on load of `#/swap`. A **Clear form** text button resets everything (no confirm dialog, since the action is cheap to redo).

### 4.6 Generation status (detail view)

- **Trigger:** after submit, by clicking a History row, or by opening `#/generations/<id>` directly.
- **Layout (center):** a header row (`Object Swap · gen_xxxx…` + state badge + origin tag **UI** / **MCP · <client>**), then a progress bar, then sections: **Output**, **Request** (mapping summary, source and references with thumbnails), **Attempts** (number, state, start/end, error), **Activity** (an event timeline: time · event · surface).
- **Details panel:** generation ID, quote ID, request hash, estimate snapshot (MOCK), origin, origin client, created/updated/completed times, output asset IDs and SHA-256.
- **State transitions and what the user sees:**

| State | Badge | Progress | Output section | Actions |
| --- | --- | --- | --- | --- |
| *loading* (first fetch) | — | skeleton | skeleton | — |
| `queued` | neutral "Queued" | indeterminate shimmer (static stripes under reduced motion) | "Waiting for the mock provider…" | — |
| `running` | blue-grey "Running · 45%" | determinate bar | "Generating (mock)…" | — |
| `ready` | green "Ready" | full, then hidden | video player + caption + Download video / Download manifest | — |
| `failed` | red "Failed" | hidden | error code + message ("The mock provider reported it was unavailable (scripted failure drill).") | **Retry** (primary) |
| *not found* | — | — | "No generation `gen_…` in this workspace." + link to History | — |

- **Feedback:** each transition is announced in the live region. The Activity timeline appends the event without re-rendering the whole list, so focus and scroll position are kept.
- **Refresh:** a full reload re-fetches by ID and shows the persisted state. Polling resumes if the generation is active.

### 4.7 Retry

- **Trigger:** the **Retry** button, shown only in `failed`. Over MCP, `tramela_retry_generation`.
- **Timing:** on click it disables immediately and reads "Retrying…". On success the state returns to `queued`, a new Attempt row (#2) appears, and focus moves to the state badge.
- **Duplicate safety:** if the generation is no longer `failed` (for example retried from MCP meanwhile), the server returns the current state with `deduplicated: true` and the UI simply shows it.
- **Failure of the retry request itself:** inline error under the button. The button re-enables.

### 4.8 Job history

- **Trigger:** the History nav item, `#/history`.
- **Layout:** a table with hairline row dividers. Columns: State badge · Generation (short ID) · Source · Mapping summary · Origin (UI / MCP · client) · Created (relative). Filter chips **All · UI · MCP** (a single-select radio group) persist in the URL query (`#/history?origin=mcp`).
- **Keyboard:** rows are links. Tab moves row to row, and Enter opens the generation. Filter chips use arrow keys.
- **Feedback:** active rows update in place while polling. A newly arrived row (for example from MCP) is inserted at the top with a 120 ms background flash (none under reduced motion) and announced ("New generation from MCP").
- **Empty:** "No generations yet. Start one in Object Swap, or from an MCP client." with a link to `#/swap`.
- **Filtered empty:** "No generations from MCP yet."
- **Refresh:** reload keeps the filter (from the URL).
- **Error:** inline error + Retry, plus the connection banner if relevant.

### 4.9 Artifact retrieval

- **Video:** an inline `<video controls preload="metadata">` served by `GET /api/assets/:id/content` with HTTP Range support. The caption carries the MOCK notice.
- **Download:** links to `…/content?download=1` (`Content-Disposition: attachment; filename="tramela-<gen>-output.mp4"`), plus a manifest JSON download. The details panel shows the SHA-256, so the user can check the bytes.
- **MCP:** `tramela_get_artifact` returns the metadata as text and the bytes as an embedded resource (`uri: tramela://assets/<id>`, `mimeType`, `blob` base64). With `include_content: false` it returns the metadata only.
- **Failure:** if the bytes are missing from the object store, the API returns `410 artifact_missing`, and the UI shows "Output file is missing from local storage." with no player.

### 4.10 Library

- **Trigger:** the Library nav item. It lists all fixture assets grouped as **Source footage** and **References**, with thumbnail, label, kind, size, SHA-256 (truncated, full in the details panel) and the "Synthetic fixture · CC0" tag. Selecting a row shows details. Source rows offer "Use in Object Swap", which sets the draft source and navigates.
- **Empty:** as in § 4.1.

### 4.11 Future capabilities

- Motion Transfer and Prompt-to-Video in the nav are `aria-disabled="true"`, non-focusable list items (not links), styled muted, with the hint "Not in v0.1". Hovering shows a tooltip, "Planned capability. Not available yet." Clicking does nothing, and no route exists for them.

## 5. Accessibility checklist

- Colour is never the only signal: badges carry text, and the MOCK tag carries text.
- Contrast is ≥ 4.5:1 for body text in both themes.
- Every input has a visible label. Inline errors are linked with `aria-describedby`.
- The progress bar uses `role="progressbar"` with `aria-valuenow` (determinate) or no value (indeterminate).
- Video has a text caption. Download links have descriptive text.
