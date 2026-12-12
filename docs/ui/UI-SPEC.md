# Claim processing: UI specification

Status: approved design direction ("Direction A"), ready to implement.
Audience: Claude Code and reviewers. Read this file, `tokens.css` and the mockups in `reference/` before changing the frontend.

## 0. How to use this spec

- **Scope is the frontend only** (`frontend/`, React + Vite + TypeScript). Do not change BPMN, DMN, workers or database schema to fit the UI. If a screen needs data the API does not return, stop and list the missing fields with a proposed endpoint change; implement it only after approval, test-first.
- **The mockups in `reference/` are visual references, not code to copy.** They use inline styles and sample data. Build real components that use the variables in `tokens.css`.
- **Sample data in the mockups is invented** (claimant names, CN-1005 to CN-1011, reasons, counts). Always render real API data.
- **Work test-first**, slice by slice (section 9). Keep the existing polling (5 s), act-as switcher and `X-User` header behaviour unchanged.
- **Accessibility is part of done** (section 8).

## 1. Design principles

1. **Show the next action.** Every screen answers "what do I need to do, and what is urgent?" before the user opens anything.
2. **One decision per row.** Dense lists stay calm: each row carries at most one control.
3. **State consequences before the click.** Buttons and summaries say who will be notified, what will be reverted, what will start.
4. **Quiet defaults, loud exceptions.** Defaults (Auto routing, default SLA) are grey text. Only exceptions get colour: SLA breached, possible duplicate, high amount.
5. **Destructive actions are separated and confirmed.** Reject, Cancel and Reassign are never next to the primary button and always need a confirmation step.
6. **IDs never wrap.** References and claim numbers use the mono font and `white-space: nowrap`.

## 2. Visual language

All values are in `tokens.css`.

- **Fonts:** Inter for UI; JetBrains Mono for request references, claim numbers and claimant refs only.
- **Colour:** light neutral canvas, white panels, dark side menu, one blue accent. Status colours always come with a text label.
- **Status mapping** (use one `StatusBadge` component):

| Value | Label | Tokens |
|---|---|---|
| `RECEIVED`, `TRIAGE` | Triage | warn |
| `IN_VERIFICATION` | Verifying n/N | info |
| `AWAITING_APPROVAL` | Awaiting approval | review |
| `COMPLETED` | Completed | success |
| `REJECTED` | Rejected | danger |
| `CANCELLED` | Cancelled | neutral chip |

- **SLA mapping** (`SlaBadge`): breached → danger, "SLA breached 2h ago" / "Overdue"; due within 24 h → warn, "Due in 3h"; otherwise → info, "Due in 2d". Completed late → small danger text "Late".
- **Decision mapping:** `APPROVED` → success "Approved"; `REJECTED` → danger "Rejected"; `INCONCLUSIVE` (rules) → warn "Needs review".

## 3. App shell

Reference: every file in `reference/`.

- **Side menu** (dark, `--nav-width`): app name "Claims", then links **Requests**, **My tasks** (count badge = open tasks for the acting user), **All tasks** (admins only). Active item uses `--nav-item-active` and `aria-current="page"`. Below 768 px the menu becomes a top row of links that wraps.
- **Header bar** (white): page title or breadcrumb on the left; on the right the **Acting as** select (unchanged behaviour) and the **notification bell**.
- **Bell:** 44×44 button, `aria-label="Notifications, N unread"`, red count dot only when unread > 0, opens the panel in section 7.5. The count must equal the panel's unread count.
- **Content:** list pages use full width; focused task pages (triage, verify, approve) use `--content-max` and a slim top line `← My tasks · Task 2 of 4 · Next →` (previous/next within the acting user's task list).

## 4. Shared components

Build these first; every screen uses them.

| Component | Purpose / rules |
|---|---|
| `StatusBadge` | Request status, per section 2. Pill, `--text-sm`, medium weight, no wrap. |
| `SlaBadge` | SLA state from due time and breached flag; recalculates on each poll. |
| `DecisionBadge` | APPROVED / REJECTED / INCONCLUSIVE. |
| `Flag` | Small square-ish warn label in a row: "Possible duplicate", "High amount". |
| `MonoId` | Reference or claim number; mono font, no wrap, optional copy-to-clipboard button. |
| `Button` | Variants: `primary` (accent), `secondary` (outline), `danger-outline`, `ghost`, `link-danger`. Min height `--control-height`. Disabled state with explanation text next to it, never a silent disabled button. |
| `Select`, `TextArea`, `Checkbox` | Native elements styled with tokens; every one has a visible `<label>` or `aria-label`. |
| `ConfirmDialog` | Used for Reject request, Cancel request, Reassign. Title states the consequence; confirm button repeats the verb ("Cancel request", not "OK"). |
| `EmptyState`, `ErrorBanner`, `Skeleton` | See section 6. |
| `DataTable` | Plain `<table>` with `<thead>`/`<tbody>`, `th scope="col"`, first cell `th scope="row"`; header row `--color-surface-2`; row dividers `--color-divider`; wrapped in `overflow-x: auto`. |

## 5. Screens

### 5.1 Requests (`/#/requests`)

Reference: `reference/requests.html`. **Implement the improved column set below; the mockup still shows 7 columns.**

**Purpose:** see every incoming request and where it is in the process; add new requests.

**Intake row** (one slim row above the list, not two big panels):
- `Upload CSV` (file picker + Upload button; helper "One CSV with one or more claims, up to 5 MB").
- `Simulate email` and `Resend last` (demo profile only; hide when the endpoint is unavailable). Tooltip or helper on Resend: "Reuses the same Message-ID, so it should be ignored as a duplicate."
- After upload: inline success with the new reference as a link, or an error banner with the API message (400 bad file, 503 retry).

**Filters:** pill tabs with counts: All · In progress · Completed · Rejected or cancelled.

**Table columns (5):**
1. **Reference**: `MonoId`, second line "3 claims".
2. **Status**: `StatusBadge`, merged with outcome when finished, e.g. "Completed · 2 approved, 1 rejected"; for in-progress requests show SLA problems as a small danger line ("2 SLA breaches").
3. **From**: channel icon (mail or upload) + sender.
4. **Received**: time on line 1, relative day on line 2 ("Today", "Yesterday", else date).
5. **Action** (right aligned): `Cancel` (danger-outline, opens `ConfirmDialog`) only when status is TRIAGE, IN_VERIFICATION or AWAITING_APPROVAL; `Audit` link when finished.

**Narrow widths (< 900 px):** rows become stacked cards: reference + status on the first line, sender + time on the second, action on the right.

**Paging:** "Showing 20 of N" + Load more.

### 5.2 My tasks and All tasks (`/#/tasks`, `/#/tasks/all`)

**Purpose:** a work queue. Use the same list component for both; All tasks is admin-only and shows every task.

**Grouping** (My tasks):
- **Unclaimed in claims-admins** (group tasks with no assignee): row shows task name, `MonoId` + claim count, age, `SlaBadge`, and a `Claim` button. Clicking the row opens the task read-only; the Claim button assigns it to the acting user. Collapse to 3 rows with "Show N more".
- **Assigned to you**: row shows task name, `MonoId`, `SlaBadge`. Sorted by SLA: breached first.

**All tasks** adds an Assignee column and filters: All · Breached · Unassigned · Mine.

**Opening a task:**
- Triage and Approve outcome open as **full-width focused pages** (5.3, 5.5).
- Verify / Review open as focused pages too (5.4); the list is reachable via the top line.

### 5.3 Triage claims (focused page)

Reference: `reference/triage.html` (8-claim example).

**Header:** eyebrow "Triage claims" + `SlaBadge`; title `MonoId` of the request; meta line "N claims · uploaded by X / received from email · time · assigned to you / group". Right side: Reassign select + Reassign button (opens `ConfirmDialog`). If the task is unassigned, show `Claim task` instead and make the table read-only until claimed.

**Routing table (one row per claim):**

| Column | Content |
|---|---|
| Select | checkbox; header checkbox selects all |
| Claim | claimant name (semibold) + optional `Flag`; second line `MonoId` · type · claimant ref |
| Amount | right aligned, tabular numbers; column header shows the currency if all claims share one, else per-row currency |
| Route to | **one select per row**: `Auto (rules)` + every active user with handler or admin role. Choosing a person means manual verification. Auto rows render the select in muted style. |
| SLA | Auto rows: "—". Person rows: default SLA for the claim type in muted text + `Edit` link that opens an inline number + unit (hours/days) input. A custom value shows in semibold. |

**Defaults:** every claim starts as `Auto (rules)`. Unknown types are GENERIC (backend rule).

**Flags** (show only if the API provides the data): duplicate suspicion → "Possible duplicate"; amount above a configurable threshold → "High amount".

**Bulk actions:** a light strip (accent tint) appears only when at least one row is selected: "N selected · Route to [select] · Apply · Clear".

**Footer** (sticky to the bottom of the panel when the table is taller than the viewport; a plain row otherwise):
- Left: `Reject whole request…` (link-danger, `ConfirmDialog`: "Reject request REQ-…? No claims will be verified. The sender is informed.").
- Middle: live summary "5 to rules, 3 to people · Casey 2, Drew 1 will be notified".
- Right: `Complete triage` (primary). Disabled with a reason if any person-routed claim lacks an assignee.

**Errors:** 409 (task claimed or completed by someone else) → error banner "Avery Admin completed this triage a moment ago" + button "Back to my tasks". 400 validation → messages under the affected rows.

### 5.4 Verify claim / Review claim manually (focused page)

Reference: `reference/verify-claim.html` (shown as the assigned handler).

**Header:** `MonoId` + type chip; title = claim description; right: "Assigned to you by X".
**SLA banner:** only when breached. Calm wording: "SLA breached at 11:12 PM yesterday. You and Avery Admin were notified. You can still decide; it will be marked late."
**Left column:**
- **Claim** panel: amount (large), incident date (+ "N days before claim"), claimant, claimant ref (`MonoId`), description.
- **Request** panel: request `MonoId`, source, status, and the other claims of the same request with their assignee and SLA state.

**Right column, "Your decision":**
- Two large radio cards: Approve / Reject.
- Reason textarea, required; helper "Required. Shown in the audit log and to the admin."
- Submit button label follows the choice: "Submit approval" / "Submit rejection". Disabled until a decision and a reason are given; the reason for disabling is shown as text.
- Footnote: "Your decision is recorded when the whole request finishes verification, then X signs off the outcome."

**Not the assignee:** decision column is replaced by "Only Drew Handler can complete this task." plus, for admins, a Reassign control.
**Review claim manually** (rules inconclusive) uses the same page with an extra line "Rules result: inconclusive for GENERIC" above the decision.

### 5.5 Approve request outcome (focused page)

Reference: `reference/approve-outcome.html`.

**Header:** eyebrow "Approve request outcome · all claims are decided"; title `MonoId`; meta "uploaded by X · triaged by you · N claims".
**Summary tiles:** Approved count, Rejected count, Approved amount (sum per currency), Decided late "n of N".
**Decisions table:** Claim (`MonoId` + claimant · type) · Amount · `DecisionBadge` · Reason · Decided by (+ "SLA breached" or "After rules were inconclusive" as a second line).
**Action bar:**
- Left: icon + "**Cancelling now reverts all N recorded decisions.** Each claim returns to its earlier state and the revert is written to the audit log."
- `Cancel request` (danger-outline, `ConfirmDialog` that repeats the revert consequence).
- `Approve outcome` (primary).
- Footnote: "The sender is told the outcome only after you approve."

This screen is where BPMN compensation becomes visible; keep the revert wording exact.

### 5.6 Notifications panel

Reference: `reference/notifications-panel.html` (440 px wide dropdown from the bell).

- Header "Notifications" + `Mark all read`.
- Tabs: All · Unread · SLA.
- Groups by day: Today, Yesterday, then dates.
- Item: type icon in a tinted circle (group task = info, assigned = neutral, SLA breached = danger), bold title ("New task for claims-admins", "Assigned to you", "SLA breached"), second line task + `MonoId`, time, unread dot. Clicking opens the task and marks it read.
- Footer link "See all notifications".
- Empty: "You're all caught up."

## 6. States every screen needs

| State | Treatment |
|---|---|
| Loading (first load) | Skeleton rows matching the table layout; no spinner over the whole page. |
| Polling refresh | Silent; never reset scroll position or form input. New rows fade in. |
| Empty | `EmptyState` with one sentence and the next action, e.g. Requests: "No requests yet. Upload a CSV or simulate an email." My tasks: "Nothing assigned to you." |
| API error | `ErrorBanner` at the top of the panel with the message and Retry. |
| Conflict (409) | Specific message naming who changed it, and a way back (see 5.3). |
| Success after submit | Return to the task list with a toast "Triage completed. Casey and Drew were notified." |
| Not allowed (403) | "Only admins can see this page." with a link to My tasks. |

## 7. Data the UI needs

Map these to the existing API client in `frontend/src`. If a field is missing, list it before building (see section 0).

- **Request:** reference, receivedAt, channel (EMAIL / UPLOAD), sender, claimCount, status, approvedCount, rejectedCount, slaBreachCount (in progress), cancellable flag.
- **Task:** taskKey, name, requestReference, claimNumber, assignee, candidateGroup, createdAt, slaDueAt, slaBreached.
- **Claim:** claimNumber, type, claimantName, claimantRef, amount, currency, incidentDate, description, duplicateSuspected, decision, reason, decidedBy, decidedLate.
- **Triage submit:** per claim { claimId, route: AUTO | MANUAL, assignee?, slaDuration? }.
- **Users:** username, displayName, role, active (for Route to and Reassign).
- **Notification:** id, type, title, taskKey, requestReference, claimNumber, createdAt, readAt.

## 8. Accessibility (part of the definition of done)

- Real `<button>`, `<a href>`, `<input>`, `<select>` everywhere; no click handlers on divs.
- Every control has a visible label or `aria-label`; icon-only buttons have `aria-label`.
- Minimum target size `--control-height` (44 px) for primary controls; `--control-height-sm` only inside dense rows.
- Text contrast at least 4.5:1 (tokens already meet this; do not use `--color-faint` for text people must read).
- Colour never carries meaning alone: every badge has text.
- Visible focus style using `--focus-ring`.
- Tables use `th scope`. Dialogs trap focus and return it on close.

## 9. Implementation order (one commit per slice, test-first)

1. **Tokens + shell**: import `tokens.css`, fonts, side menu, header, bell count. Test: nav renders, active item has `aria-current`, bell label shows unread count.
2. **Shared components** (section 4). Tests: badge mappings for every status, SLA and decision value.
3. **Requests** (5.1). Tests: 5 columns; Cancel only for cancellable statuses; outcome merged into status; IDs do not wrap.
4. **Task lists** (5.2). Tests: grouping, sorting by SLA, Claim button assigns.
5. **Triage** (5.3). Tests: default Auto; choosing a person enables SLA edit; bulk apply; summary text; Complete disabled with reason; 409 banner.
6. **Verify / Review** (5.4). Tests: submit disabled until decision + reason; label follows choice; non-assignee view.
7. **Approve outcome** (5.5). Tests: totals; revert warning shows the right count; Cancel opens confirm.
8. **Notifications panel** (5.6). Tests: grouping by day, unread count equals bell, click marks read.
9. **States pass** (section 6) and update the Playwright smoke test selectors.

Use Vitest + React Testing Library for components; keep the existing Playwright smoke test passing after every slice.

## 10. Out of scope

- Real login / SSO (act-as stays).
- SSE push (polling stays).
- Manager hierarchy views.
- Dark mode, internationalisation.
