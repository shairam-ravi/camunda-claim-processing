# Plan (rev 3): Claim-processing MVP on Camunda 8, 1.5 days

## Context
This is an interview demo. The full plan (rev 2) was too big, so the user asked for a **1.5-day MVP**. It keeps the core story:
- Intake (upload, plus a simulated email) → admin triage → each claim goes to AUTO (DMN) or MANUAL verification.
- SLA notifications.
- Cancelling a request **with compensation**.

Production concerns move to a "Deferred (production)" section.

**Ways of working:** write tests first; BPMN with swimlanes, produced through the `bpmn-modeler` skill.

Done so far: step 1 of rev 2, the decisions section and `docs/TESTING.md`, committed on `feat/claim-processing`.

## Verified facts
- Camunda **8.10.13** is the latest stable release. Its `camunda-spring-boot-starter` and `camunda-process-test-spring` 8.10.13 POMs both declare **Spring Boot 4.1.3**, so the backend pins Boot 4.1.3.
- In 8.10, the Orchestration Cluster supports **PostgreSQL as RDBMS secondary storage**, with Operate and Tasklist fully supported. We use the `camunda.data.secondary-storage.type: rdbms` config (as in camunda-distributions `application-postgresql.yaml`), so there's no Elasticsearch.
- Compensation in 8.10:
  - Handlers inside a **called child process are not invoked**.
  - A **multi-instance activity is compensated only once all its instances have completed**.
  - A handler for a multi-instance activity runs once, unless the handler itself is multi-instance.
  - An event subprocess can broadcast compensation to its outer scope.

  The design below follows from these rules.

## Runtime: one Camunda
`infra/docker-compose.yml` runs:
- `camunda/camunda:8.10.13`, the Orchestration Cluster (Zeebe, Operate, Tasklist API and Identity in one container). It mounts `infra/camunda/application.yaml`, which sets RDBMS secondary storage, basic auth `demo/demo` and an unprotected API for local use.
- `postgres:16`, with an init script that creates two databases: `camunda_secondary` and `claims`.

You stop c8run yourself. CPT tests use **Testcontainers**, which starts its own runtime, so `./mvnw test` doesn't depend on the compose stack.

---

## BPMN design (rev 3: compensation-capable)
The key change: **children only determine a decision. The parent records it.** That puts the "Record decision" step in the parent's scope, where compensation can reach it.

### `claim-request.bpmn`
The pool is "Claim request". It has three lanes:
- **Intake system**
- **Claims admin**
- **Request coordinator**, which is system work

**Flow:**
1. Start event **Request received**.
2. User task **Triage claims** (`candidateGroups=claims-admins`).
   - Non-interrupting timer boundary `=triageSla` → service task "Notify admins of overdue triage".
3. Gateway **Any claims to verify?**
   - `=count(claimRoutes) > 0` → step 4.
   - Default flow → service task "Mark request rejected" → end event **Request rejected**.
4. Call activity **Verify claim**, parallel multi-instance over `claimRoutes`.
   - `outputCollection=verificationResults`.
   - `outputElement={claimId, decision, reason, decidedBy}`.
5. Service task **Record decision**, parallel multi-instance over `verificationResults` (job `record-decision`, idempotent).
   - **Compensation boundary** → handler **Revert decision** (job `revert-decision`). The handler is itself multi-instance, so it runs once per claim.
6. User task **Approve request outcome** (`assignee=triagedBy`), with an SLA timer as in step 2.
   - The triaging admin signs off the outcome before the sender is told.
   - This also gives the cancellation a real window after decisions have been recorded.
7. Service task **Finalize request** → end event **Request completed**.
8. **Interrupting message event subprocess** "Request cancelled" (correlation `=requestId`):
   - Compensation throw event "Recorded decisions reverted", broadcast to the process scope.
   - Then service task "Mark request cancelled" → end event **Request cancelled**.

**What a cancellation does, by timing:**
- **During triage or verification:** the children are terminated and nothing has been recorded, so the compensation broadcast finds no completed `Record decision` and does nothing. Claims are marked CANCELLED.
- **During outcome approval:** `Record decision` has completed, so `Revert decision` runs once per claim. The compensation test proves this.

### `claim-verification.bpmn`
The pool is "Claim verification". It has three lanes:
- **Verification engine**
- **Claims handler**
- **Claims admin**

The child **writes nothing to the database**. It only returns `decision`, `reason` and `decidedBy`.

**Flow:**
1. Start event **Claim routed**.
2. Gateway **Verification mode?**
   - `="AUTO"` → business rule task **Evaluate claim rules** (DMN `=dmnDecisionId`; output mapping sets decision and reason, and `decidedBy="system"`).
     - Gateway **Auto result?**: `APPROVED` or `REJECTED` → merge → end event **Claim verified**.
     - Default flow (`INCONCLUSIVE`) → admin review.
   - `="MANUAL"` → user task **Verify claim** (`assignee=assignee`).
     - Non-interrupting timer boundary `=slaDuration` → service task **Notify SLA breach**, which notifies the current assignee and `assignedBy`.
   - Default flow → admin review.
3. **Admin review:** user task **Review claim manually** (`assignee=assignedBy`), with the same SLA timer pattern.
4. All paths merge at an explicit gateway → end event **Claim verified**.

**Rules failures:** every DMN ends with a catch-all row that returns `INCONCLUSIVE`. An unknown claim type is mapped to the GENERIC DMN at triage. A technical DMN failure becomes an incident. That's why rev 2's `RULES_ERROR` boundary is dropped.

**Notifications:** every user task has the task listeners `creating` and `assigning` → `task-notify`. The skill's lint checks this.

---

## `bpmn-modeler` skill (rev 3: no layout engine)
- **Create mode:**
  - From `docs/REQUIREMENTS.md`, write the **failing CPT tests** first.
  - Then write the semantic BPMN/DMN XML, with a pool, lanes and the Zeebe extensions.
  - Add a **coarse placeholder DI**: coordinates typed directly on a fixed grid, one row per lane, straight edges. It exists only so Desktop Modeler can open the file.
- **Your one-time step:** open each `.bpmn` file in **Camunda Desktop Modeler**, lay out the lanes properly, save and commit.
- **Change mode** (any later requirement change):
  1. Update the traceability table.
  2. Write or adjust the failing CPT test.
  3. Edit the XML, **including DI**. Each new shape is placed next to its neighbours in the correct lane. Moved flows get their waypoints re-routed. Removed elements lose their DI too.
  4. Lint, then run the tests.
- **`scripts/lint.mjs`:**
  - Runs `bpmnlint` with the `recommended` rules and `camunda-compat` (8.10).
  - Adds custom checks: every flow node is in a lane, every user task has both listeners, every exclusive gateway with more than one outgoing flow has a default, every element has a name, every DI shape and edge references a real element, and every element has DI.
  - Dependencies are installed under `.claude/skills/bpmn-modeler/scripts/` only, with `node_modules` git-ignored.
- **References:** `conventions.md`, `worker-recipe.md` (test → worker → idempotency), and `traceability-template.md`.

## Data (Postgres `claims` database, Flyway V1)
| Table | Columns |
|---|---|
| `claim_request` | `reference_no`, `channel`, `sender`, `subject`, `source_message_id` (unique), `status`, **`needs_review`** (R-1.2), `process_instance_key`, `triaged_by`, `approved_count`, `rejected_count` (DEC-11) |
| `request_document` | Original email or upload: `filename`, `content_type`, `size_bytes`, `sha256`, `content` (bytea in the MVP) (DEC-11) |
| `claim` | Core generic fields; `attributes` JSONB (free-form in the MVP); `routing_mode`, `assignee`, `assigned_by`, `sla_breached`, `decision`, `decision_reason`, `decided_by`, `decided_at`, `status`, `duplicate_of` (R-1.3, DEC-11) |
| `claim_type_def` | `code`, `default_sla`, `dmn_decision_id` (INSURANCE, EXPENSE, GENERIC) |
| `claim_event` | Audit log; unique `(claim_id, type, job_key)` for idempotency. It records DECISION_RECORDED, DECISION_REVERTED and CANCELLED. |
| `request_event` | **Flyway V2.** Audit of every request status change (O-1): `from_status`, `to_status`, `actor`, `job_key`; unique `(request_id, to_status, job_key)`. Written only by `RequestStatusService` (DEC-14). |
| `app_user` | `username`, `display_name`, `email`, `role` (ADMIN/HANDLER), `active` |
| `notification` | `recipient`, `type`, `ref`, `task_key`, `message`, `created_at`, `read_at`; unique `(recipient, type, task_key)` |

Process variables are IDs and routing fields only, plus the short `decision`/`reason`/`decidedBy` that a child returns.

## Backend (Spring Boot 4.1.3, Java 21, `mvnw`, starter 8.10.13)
| Package | Contents |
|---|---|
| `intake` | CSV parser; `RequestIntakeService.ingest` saves the request and starts the process in one transaction (a failure rolls back and returns 503); `POST /api/requests` (upload); `POST /api/dev/simulated-email` (`demo` profile only) |
| `workers` | `record-decision`, `revert-decision`, `finalize-request`, `mark-request-rejected`/`-cancelled`, `notify-sla-breach`, `notify-overdue-triage`, `task-notify` |
| `notifications` | Database storage; `GET /api/notifications?afterId=` for polling; `EmailSender` → `LoggingEmailSender` |
| `tasks` | Facade over Camunda's user-task search, assign and complete. My tasks; **All tasks** (admins only); triage completion with validation; `POST /api/requests/{id}/cancel` publishes the cancel message |
| `actas` | `X-User` header → `CurrentUser`, looked up in `app_user` for the role; 403 on admin-only endpoints |
| Read endpoints for the pages (step 8) | `GET /api/requests` (recent requests with status, for the Requests page and its cancel button); `GET /api/users` (active handlers and admins, for the triage form's assignee picker, R-3.1) |

## Frontend (React, Vite, TypeScript)
- A user switcher in the header ("acting as…", stored in localStorage, sent as `X-User`).
- Pages:
  - **Requests**: upload, the "Simulate incoming email" button, and cancel.
  - **My tasks**.
  - **All tasks** (admins).
  - **Triage form**: per claim, Auto or Manual + assignee + SLA.
  - **Verify / Review form**.
  - **Approve outcome**.
- A notification bell. Tasks and notifications are **polled every 5 seconds**.
- `samples/`: a 3-claim CSV, an unparseable file, and a duplicate Message-ID case.

## Test-first catalogue
**CPT** (written before the BPMN):
- Triage is created for `claims-admins` with its listener job.
- Empty routes → request rejected.
- Three routes → three children.
- AUTO: approved, rejected, and inconclusive → admin review.
- MANUAL is assigned to the chosen user.
- An unknown mode → admin review.
- The verification SLA breach notifies and the task stays active (clock control). The triage SLA breach also notifies.
- `Record decision` runs once per result, then the approve-outcome task, then finalize → completed.
- **`cancelDuringOutcomeApprovalRevertsRecordedDecisions`**: `revert-decision` runs once per claim, and the request ends as "Request cancelled".
- **`cancelDuringVerificationTerminatesChildrenWithoutCompensation`**: `revert-decision` never runs, and the children are terminated.

**DMN:** a table test per decision, including the catch-all row.

**Unit and slice tests:**
- CSV parser.
- `RequestIntakeService`: N claims created, duplicate Message-ID ignored, unparseable file still goes to triage, rollback when the process start fails.
- Each worker, including the idempotent repeat. `revert-decision` restores the claim to its pre-decision state and writes an audit event.
- Simulated-email endpoint exists only in the `demo` profile. `X-User` role checks.
- Notification polling with `afterId`.

**Frontend:** Vitest for the triage form rules.

**End to end:** **one Playwright smoke test at the end**: upload → triage → verify → approve outcome → completed.

## Build order (about 1.5 days; red → green → commit per slice)
| When | Slice |
|---|---|
| D1 AM | **0.** Write `docs/PLAN.md`, `REQUIREMENTS.md`, `TESTING.md` and `DECISIONS.md`. **Stop for approval.** **1.** The skill and lint. **2.** CPT tests (red) → BPMN/DMN with placeholder DI (green) + `process-spec.md`. **→ Hand-off: you lay out the lanes in Desktop Modeler** while I continue. |
| D1 PM | **3.** Compose, backend skeleton, Flyway. **4.** Intake. **5.** Workers, including revert-decision. |
| D2 AM | **6.** Notifications and polling. **7.** Tasks facade and act-as. **8.** Frontend. **9.** Playwright smoke test, README demo script, `code-review`. |

**Plan change (2026-12-12, approved by the user after step 5):** step 5 is extended with the `request_event` table (Flyway V2) and `RequestStatusService`, so that O-1 also covers request status changes. Rejected requests cancel their claims (R-3.2 clarification). No BPMN change. See DEC-13 and DEC-14.

**Plan change (2026-12-13, approved by the user):** the demo stack listens on this machine only (backend, Postgres, Camunda bound to 127.0.0.1). See DEC-5.

**Plan change (2026-12-13, decided by the user):** assignment audit (O-1) is not built. Status changes and decisions are already audited, which is enough for now. See the O-1 clarification and DEC-16.

**Plan change (2026-12-13, approved by the user):** a GitHub Actions CI workflow (frontend, BPMN lint, backend, then the e2e smoke test), with branch protection on `master` requiring all four to pass. See TESTING.md (CI).

**Plan change (2026-12-13, approved by the user):** a notification sound for actionable notifications (assigned, SLA breached, triage overdue), on by default with a toggle in the notifications panel. Frontend only. See DEC-20.

**Plan change (2026-12-13, requested by the user after the UI restyle):** uploading a request is admin-only. Handlers keep read access to the request list. See the R-1 clarification and DEC-12.

**Plan change (2026-12-12, approved by the user after step 7):** step 8 adds two read endpoints the pages need, `GET /api/requests` and `GET /api/users`. Adding claims by hand in triage (R-1.2) is deferred. Assignment audit (O-1) stays open; see DEC-16.

### Cut line
If we're behind schedule at the **end of D1**, drop scope in this order until we're back on track:
1. The Playwright smoke test. The CPT and unit tests still cover the behaviour.
2. The "Simulate incoming email" button. The endpoint and its tests stay.
3. The notification bell UI. The notification rows and the polling endpoint stay.

Each item dropped gets a one-line note under "Deferred (production)".

## Doc changes in step 0
- **`docs/PLAN.md`**: this plan.
- **`docs/REQUIREMENTS.md`:**
  - R-1: email is simulated in the demo, CSV only.
  - R-1.1: attributes are free-form.
  - R-4: in-app (polled) + logged email.
  - **R-5.3**: the admin approves the request outcome, then the request is completed.
  - **R-3.3**: cancelling after decisions are recorded reverts them (compensation). Cancelling before then terminates verification work.
  - **R-6**: admins see all tasks.
  - R-5.1: inconclusive → admin review; a technical DMN failure → incident.
  - Mark the deferred items.
- **`docs/TESTING.md`:** the catalogue above. GreenMail and OpenAPI contract tests removed. Playwright is one smoke test at the end. Compensation tests added.
- **`docs/DECISIONS.md`:**
  - The SSE design kept for later: registry, `Last-Event-ID` replay, cookie auth, LISTEN/NOTIFY for scaling out.
  - Act-as instead of auth.
  - Polling.
  - Child-decides/parent-records for compensation.
  - One Camunda runtime with RDBMS.
  - Version pins.

## Deferred (production)
- **Assignment audit (O-1):** status changes and decisions are audited; assignment and reassignment steps aren't, until a need arises. Options A/B in DEC-16.
- **Spring Security / login:** an act-as user switcher with an `X-User` header is enough to demo roles. Real authentication needs SSO/OIDC wiring, which isn't the point of the demo.
- **SSE push:** polling every 5 seconds is simple and good enough. The SSE design is kept in `DECISIONS.md`.
- **Team hierarchy:** admins see all tasks, so Group and Team merge into "All tasks". A manager tree adds data and UI for little demo value.
- **Outbox retry for process start:** a single transaction with rollback and a 503 keeps the data consistent. Retry only matters under real infrastructure failures.
- **OpenAPI contract tests:** there is one frontend and one backend in one repo, so there are no outside consumers to protect yet.
- **XLSX intake:** CSV shows the parsing path. XLSX adds Apache POI for no new behaviour.
- **Playwright-first e2e:** a single smoke test at the end; component and CPT tests already drive the design.
- **Real IMAP intake and SMTP:** the simulated-email endpoint and the logging sender use the same interfaces the real adapters will plug into.
- **Attribute JSON-Schema validation per claim type:** free-form attributes keep claims generic for the demo.
- **Adding claims by hand in triage (R-1.2):** an unparseable or empty request still reaches triage, flagged for review, with the original file kept; the admin can reject it (no routes). Hand entry needs a claim form and validation for little demo value.
- **Admin "reopen claim":** cancelling with compensation already shows how a recorded decision is undone.
- **Known limits from the code review (DEC-19):** task lists read at most 200 open tasks; two copies of one email at the same moment can give the second a 500; a lost Camunda answer when completing triage rolls back the saved routes while the process continues. Each has its production fix in DEC-19.

## Rollback (MVP)
- **Code:** one commit per slice on a branch from `master`, merged by pull request; undo a slice with `git revert`, or a whole merged pull request with `git revert -m 1 <merge commit>`.
- **Database schema:** Flyway is forward-only; in the demo, `docker compose down -v` resets everything.
- **BPMN:** redeploying the previous version from git creates a new version. Running instances stay on their own version. Use Operate to cancel instances or resolve incidents.
- **Business data:** compensation (`revert-decision`) when a request is cancelled after its decisions are recorded.

## Verification
1. `./mvnw test` is green: all CPT paths, including both compensation tests, plus unit and slice tests. The CPT runtime comes from Testcontainers.
2. `node .claude/skills/bpmn-modeler/scripts/lint.mjs` has no errors, both before and after your Desktop Modeler layout.
3. `docker compose up`, then run the backend and frontend. Operate shows both processes deployed.
4. Manual demo:
   - Upload `samples/three-claims.csv` and triage it: 1 AUTO and 2 MANUAL.
   - Act as each handler and verify.
   - Let one SLA breach: the handler and the admin get notifications, and the logged email appears.
   - Approve the outcome → COMPLETED.
   - Repeat until "Approve outcome", then **cancel**: the decisions are reverted, which shows in the audit log and in Operate's compensation path.
   - "Simulate incoming email": a duplicate is ignored.
5. `npx playwright test` passes the single smoke test.
6. Skill change-mode check (only if time allows): a dummy requirement gets a red test first, then XML and DI edits, then green.
