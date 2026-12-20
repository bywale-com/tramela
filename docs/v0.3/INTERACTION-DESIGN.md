# Tramela v0.3: Interaction design (changes from v0.1)

**Packet:** v0.3 · Base: [v0.1 interaction design](../v0.1/INTERACTION-DESIGN.md). Everything there still applies (shell, visual direction, global mechanics, accessibility). This document specifies only what v0.3 adds or changes.

## 1. Global

- **Live status line (nav footer).** It replaces "Mock provider · local workspace":
  - not configured: `MOCK` tag + "Mock only · live provider not configured";
  - configured: `LIVE` tag (terracotta outline) + "Pruna · $1.23 of $10.00 used". Clicking it opens the details panel with the budget breakdown.
- **Labelling rule.** Mock outputs keep the amber **MOCK** tag and caption. Live outputs get a neutral **AI-generated** tag and the caption "AI-generated with Pruna <model>." Never both.
- **Money.** Live amounts are shown as USD with 2 decimals and the word "about", because they are estimates of a third party's charge.

## 2. Upload (Library)

**Trigger.** The Library header has two secondary buttons: **Add source clip** and **Add reference image**. Each opens an inline panel at the top of the Library. It is not a modal, so the page stays scrollable and the user is never trapped.

**Panel contents**

| Field | Source clip | Reference image |
| --- | --- | --- |
| File | `<input type=file accept="video/mp4,video/quicktime">` | `accept="image/png,image/jpeg,image/webp"` |
| Label | Text, defaults to the file name without extension | same |
| Figures | Segmented control **1 person / 2 people**. Per figure: label (default "Person on the left" / "Person on the right", or "Main person") and position (left / center / right). | — |
| Rights | Required checkbox: "I have the rights to use this footage, including the likeness of everyone in it, for testing with Pruna." | "I have the rights to use this image and the likeness in it for testing with Pruna." |

**Mechanics**

- **Upload** (primary button) is disabled until a file is chosen and the rights box is ticked.
- On choosing a file, client-side checks run immediately: type, size (≤ 100 MB video, ≤ 20 MB image). A failure shows inline under the file field and doesn't block editing.
- On Upload, the button shows "Uploading… 42%" (from `XMLHttpRequest` upload progress), and the panel's fields are disabled. **Cancel** aborts the request.
- On success, the panel closes, the new row appears at the top of its group with a 120 ms highlight (none under reduced motion), and it is selected in the details panel. The live region announces "Uploaded <label>, 8.4 s."
- On a server rejection, an inline error under the panel gives the code and message (for example `validation_failed: duration 131 s exceeds 120 s`). The fields re-enable.
- **Keyboard and focus:**
  - Opening the panel moves focus to the file input.
  - Esc, or Cancel when idle, closes it and returns focus to the button that opened it.
  - Tab order follows the visual order.
- **Library rows** for uploads carry the tags **Uploaded** and **Rights attested** in place of "Synthetic fixture · CC0". The details panel shows the duration, dimensions, figures, attestation surface, client and time.
- **Refresh:** an in-progress upload is lost on reload. That's acceptable, because nothing is created until the server responds.

## 3. Composer changes (Object Swap)

**Section 4 "Output" becomes "Engine & output":**

- **Engine** radio list, one row each, showing name, a one-line description, and price:
  - **Mock**: "No charge · fixture output, not a real swap"
  - **Pruna p-video-replace**: "≈ $0.03/s at 720p · $0.06/s at 1080p"
  - **Pruna p-video-2-pro-replace**: "≈ $0.05/s at 480p · $0.10/s at 768p · $0.12/s at 1080p · keeps other people and audio"

  When live is not configured, the Pruna rows are `aria-disabled` with the hint "Live provider not configured" and can't be selected.
- **Resolution** select, filtered to what the engine allows. Changing the engine resets resolution to that engine's default (mock 720p, p-video-replace 720p, p-video-2-pro-replace 768p).
- **Instruction** (optional) textarea, 3 rows, with a 500-character counter. Hint: "Added to the placement instruction Tramela writes from your mapping."
- **Seed** (optional) numeric input, inside a "More" disclosure.
- **Figure limit:** if the mapping replaces more figures than the engine accepts, an inline error under Figures reads "Pruna p-video-2-pro-replace accepts up to 2 replacements." Get estimate is blocked.

**Live estimate block** (replaces the MOCK block when the engine is live):

- A **LIVE ESTIMATE** tag (terracotta outline) followed by "charged to your Pruna account".
- The total, for example **about $0.84 USD**, with the breakdown "8.4 s → 9 billable s × $0.10/s · p-video-2-pro-replace · 768p".
- A budget line: "Budget after this run: about $8.32 of $10.00 left."
- If it is over budget: a red line "This would exceed the live budget ($10.00). Raise TRAMELA_LIVE_BUDGET_USD or choose a cheaper engine." Submit stays disabled.
- An approval checkbox (required for live, absent for mock): "I approve a charge of about $0.84 to the Pruna account." It is unticked on every new estimate. **Approve & submit** is enabled only when the estimate is current *and* the box is ticked. Editing inputs after ticking clears the tick, along with the existing Out of date behaviour.
- The expiry countdown and the Out of date / Expired states work exactly as in v0.1.

**Draft persistence:** the engine, resolution, instruction and seed are saved in the draft. The approval tick is **not** saved, so a reload requires re-ticking.

## 4. Generation detail changes

- **Header:** the state badge, origin tag, and an engine tag (`Mock`, or `Pruna · p-video-2-pro-replace · 768p`).
- **Live running state:** Pruna gives no percentage, so the progress bar is indeterminate for the whole live run. A status line under it shows the phase and elapsed time:
  - "Uploading inputs to Pruna… 0:04"
  - "Submitted to Pruna · processing · 1:12"
  - "Downloading result… 1:58"

  The phase comes from the attempt's `provider_phase` and `provider_status`.
- **Ready (live):** the video player with the caption "AI-generated with Pruna <model>.", the Download video / Download manifest links, and an **AI-generated** tag.
- **Failed (live):** the code and message. For `provider_blocked`, the categories ("Blocked by Pruna's safety filter: violence"). For `provider_submit_unknown`: "Tramela can't tell whether Pruna started this job. Check the Pruna dashboard before retrying to avoid paying twice."
- **Retry (live):**
  - The **Retry** button reveals an inline confirmation in place: "Retrying starts a new Pruna job and a new charge of about $0.84. Budget left after: about $7.48." It has a required checkbox, **Confirm retry** (primary) and **Cancel**. Esc cancels, and focus goes to the checkbox when it opens.
  - Over budget: the confirmation shows the red budget line and Confirm stays disabled.
  - For mock generations, Retry behaves as in v0.1 (no confirmation).
- **Details panel:** adds the engine, provider model, resolution, Pruna prediction ID, provider phase and status, estimated cost, and submitted, finished and downloaded timestamps. Pruna file and delivery URLs are **never** shown.

## 5. History

- An engine column (`Mock` / `p-video-replace` / `p-video-2-pro-replace`) sits between Request and Origin.
- A cost column shows the estimated live cost ("about $0.84") or "—" for mock.

## 6. MCP ergonomics

- `tramela_list_capabilities` returns `live: { configured, budget_usd, committed_usd, remaining_usd }` and the engine catalogue with prices, so an assistant can show the user the cost before quoting.
- The tool descriptions for quote, submit and retry say plainly that live engines spend real money, and that the assistant must show the estimate to its user and get approval before submitting or retrying.
- `tramela_get_generation` adds `provider: { engine, model, resolution, prediction_id, phase, status, estimated_cost_usd, moderation }`.

## 7. States added (summary)

| Where | New states |
| --- | --- |
| Upload panel | idle → file chosen (valid / invalid) → uploading (progress) → success / rejected |
| Composer engine | live disabled / live available / over budget |
| Live estimate | current + unticked / current + ticked / stale / expired / over budget |
| Live run | uploading → submitted (starting / processing) → downloading → ready / failed (by code) |
| Live retry | closed → confirming (ticked / unticked / over budget) → submitting |
