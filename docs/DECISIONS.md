# Design decisions

Short records of why the system is built the way it is. Each entry says what was decided for the MVP and, where it applies, what production would do instead.

## DEC-1 Version pins
- **Decision:** Camunda **8.10.13**, the latest stable release on 2026-12-12. Spring Boot **4.1.3**.
- **Why:** `camunda-spring-boot-starter` and `camunda-process-test-spring` 8.10.13 both declare Spring Boot 4.1.3 in their POMs. Using a different Boot version risks incompatible dependencies.

## DEC-2 One Camunda runtime: Orchestration Cluster with PostgreSQL secondary storage
- **Decision:** `infra/docker-compose.yml` runs `camunda/camunda:8.10.13` with `camunda.data.secondary-storage.type: rdbms` against `postgres:16`. The same Postgres instance has a separate `claims` database for the app. There is no Elasticsearch, no Connectors and no c8run.
- **Why:** 8.10 fully supports RDBMS secondary storage for the Orchestration Cluster, Operate and Tasklist. Optimize is not supported, and we don't need it. One database engine keeps the demo light.
- **Tests:** Camunda Process Test starts its own runtime through Testcontainers, so `./mvnw test` doesn't depend on the compose stack.

## DEC-3 Children decide, the parent records (to make compensation possible)
- **Decision:** `claim-verification` only returns `{decision, reason, decidedBy}`. The parent `claim-request` records each decision in a multi-instance service task, **Record decision**. That task has a compensation handler, **Revert decision**, which is itself multi-instance.
  - Cancelling the request triggers an interrupting message event subprocess. It broadcasts compensation to the process scope.
  - An **Approve request outcome** user task sits after recording, so there is a real window in which a cancellation reverts decisions.
- **Why:** These are 8.10 compensation rules:
  - "Compensation handlers of child processes are not invoked. The triggering of the compensation stops at the call activity."
  - "The process instance invokes the compensation handler only if all instances of the multi-instance activity are completed."
  - "The compensation handler for a multi-instance activity is invoked only once, rather than for each item in the input collection."

  Recording in the child would leave decisions out of compensation's reach.
- **"Approve request outcome" is a sign-off step.** The triaging admin confirms the recorded decisions before the request is completed and the sender is told. It is also **the realistic compensation window**: the only point where recorded decisions exist and the request is still open, so a cancellation there reverts them. The step stays in production too, because a final human sign-off is normal practice for claim outcomes.
- **Consequence:** A cancellation during triage or verification has nothing to revert. The children are terminated and the claims are marked cancelled. Both cases have a CPT test.

## DEC-4 DMN failures are incidents, not BPMN errors
- **Decision:** Every DMN ends with a catch-all row returning `INCONCLUSIVE`, which sends the claim to admin review. An unknown claim type maps to the GENERIC decision at triage. A technical evaluation failure is an incident in Operate.
- **Why:** A business rule task that calls a DMN can't throw a BPMN error. Rev 2's `RULES_ERROR` boundary event could never have fired.

## DEC-5 Act-as instead of authentication (MVP)
- **Decision:** The UI has an "acting as" switcher. Each request carries an `X-User` header, and the backend looks up the role in `app_user`. Admin-only endpoints return 403 for handlers. The backend talks to Camunda with one service client.
- **Users stay in `app_user` (decided 2026-12-12).** Camunda 8.10 can hold users and groups itself (Admin UI, REST API), but with act-as and one service client Camunda never knows the acting person, so its users and authorizations would not apply. `app_user` also holds what the app needs: email, the active flag, and foreign keys from assignee, assigner and approver columns.
- **Who may see and act on a task (demo):** enforced by the backend's tasks facade, not by Camunda (DEC-16, DEC-19). In short: a user sees and opens tasks assigned to them, admins also see unassigned `claims-admins` tasks, and All tasks is admin-only. Only admins claim group tasks or reassign. Only the assignee completes a task, and triage, manual review and outcome approval also need the admin role.
- **Group gap (accepted for the MVP):** `claims-admins` is only a candidate-group name on the BPMN tasks. Camunda has no such group and no members, and the app decides membership from `app_user.role`. So Camunda Tasklist and Operate know nothing of our users and permissions. Anyone with the Camunda login can view, and could complete, any task there, bypassing the facade's checks and the database updates. In the demo, Tasklist and Operate are for looking only (README).
- **Production:** Spring Security with **OIDC/SSO** (e.g. Keycloak or Entra ID) as the single source of users and groups. Roles and groups come from token claims. The `X-User` filter is replaced by the authenticated principal. Camunda trusts the same identity provider, with its groups mapped from the same claims, so `claims-admins` becomes a real group in both places. Camunda authorizations then restrict Tasklist and Operate, and `app_user` keeps only app data (email, active) keyed by the user id from the token.
- **Risk accepted:** anyone can act as anyone. This is fine for a local demo only.
  - `GET /api/users` is open without `X-User` (decided 2026-12-12): the switcher needs the user list before anyone is chosen. It returns usernames, display names and roles only, and adds no risk beyond act-as itself, since any of those names can be sent as `X-User` anyway. With production auth it goes behind login like everything else.

- **This machine only (2026-12-13, approved by the user):** because act-as trusts `X-User`, nothing the demo runs is reachable from the network. The backend listens on `127.0.0.1` (`server.address`, overridable with `SERVER_ADDRESS` on purpose), and Docker Compose publishes Postgres, Camunda (8080, 26500, 9600) on `127.0.0.1` only. Local connections use `127.0.0.1` rather than `localhost`, which on Windows can resolve to IPv6 `::1` first. Checked by `ServerBindingTest` and the setup-script tests in CI.
## DEC-6 Notifications by polling (MVP); SSE design kept for production
- **MVP:** Workers write `notification` rows, which are idempotent on `(recipient, type, task_key)`. The UI polls `GET /api/notifications?afterId=<last>` and the task lists every 5 seconds. Email goes through the `EmailSender` interface, implemented by `LoggingEmailSender`.
- **Production design (SSE):**
  - The **database stays the source of truth.** After a `notification` row commits, a `NotificationCreated` event is published.
  - `NotificationStreamRegistry` maps each username to that user's `SseEmitter`s, one per tab. `GET /api/notifications/stream` registers an emitter and sends a heartbeat every 25 seconds.
  - Each event is sent as `event: notification`, `id: <notification.id>`, with a JSON payload.
  - **Reconnect:** the browser sends `Last-Event-ID` automatically, and the server replays unread rows with a higher id. Nothing is lost if the connection drops.
  - **Auth:** `EventSource` can't set headers, so this needs session-cookie auth, with CSRF for changes. It therefore depends on DEC-5's production auth.
  - **Scaling out:** the registry is in memory per instance. With several instances, fan out through Postgres `LISTEN/NOTIFY` or Redis pub/sub.
- **Why polling now:** it is simpler, it works with the `X-User` header, and a 5-second delay is fine in a demo.

## DEC-7 Visibility: admins see all tasks (MVP)
- **Decision:** "My tasks" lists the current user's tasks. "All tasks" (admins only) lists every open task, including unassigned group tasks.
- **Production:** an `app_user.manager_username` tree. "Team tasks" would show tasks assigned to an admin's direct and indirect reports (recursive CTE), filtered through Camunda's assignee search.

## DEC-8 Intake: single transaction, no outbox (MVP)
- **Decision:** `RequestIntakeService.ingest` saves the request and claims and starts the process in one transaction. If the process start fails, everything rolls back and the API returns 503, so the sender or uploader retries.
- **Production:** an outbox. Save first; a scheduler starts the processes for requests with `process_instance_key IS NULL`. This copes with Camunda being briefly unreachable without the client having to retry.

## DEC-9 Email simulated (MVP)
- **Decision:** `POST /api/dev/simulated-email` exists only in the `demo` profile and builds the same `IncomingRequest` that a mailbox adapter would.
- **Production:** a Spring Integration Mail IMAP adapter calling `ingest`, and an SMTP `EmailSender`. The BPMN doesn't change.

## DEC-11 Schema additions beyond the rev 3 data table
These were added in Flyway V1 during step 3, and recorded here afterwards.
- **`claim_request.needs_review`** (boolean, default false). Set by intake when a request can't be parsed or has zero claims (R-1.2). The request still starts the process and lands in triage. The flag lets the triage UI show "needs review" and lets the admin add claims by hand or reject the request. Without it, an empty request looks the same as one that hasn't been parsed yet.
- **`request_document`** table holding the original email body or upload: filename, content type, size, SHA-256 and the content as `bytea`. Admins need the source file to triage an unparseable request (R-1.2), and it's the evidence behind every claim (O-1). It was in rev 2's data model but dropped from rev 3's table by mistake.
  - **MVP:** content is stored inline in Postgres. Size is limited by the upload limit (R-1).
  - **Production:** object storage (S3 or similar), with only the key and hash kept in the row.
- Smaller columns also added in V1 for the same reasons:
  - `claim_request.subject`, `approved_count` and `rejected_count`, plus the `AWAITING_APPROVAL` status (R-5.3).
  - `claim.duplicate_of`, which flags duplicates without rejecting them (R-1.3).
  - `app_user.display_name` and `email`, used by the logging email sender (R-4).

## DEC-12 Intake details (step 4)
- **Request reference** is `REQ-yyyyMMdd-XXXXXX`: a UTC date plus 6 characters from an alphabet without 0/O/1/I. It is the process variable `requestId` and the correlation key for `RequestCancelled`. Workers look requests up by it, so no database id leaks into Camunda (D-4).
- **When `needs_review` is set (R-1.2):**
  - the file is unparseable;
  - no claims were found;
  - some rows were skipped (the valid rows are kept);
  - an email has no CSV attachment.

  The problems are returned in the response and logged.
- **Upload limit:** 5 MB per file, CSV only (by `.csv` extension). Anything else is a 400 problem response. Spring's multipart limits are set higher (10/25 MB) so the controller, not the servlet container, gives the error.
- **Uploader:** the acting user, resolved through act-as (DEC-16). Only admins may upload (changed 2026-12-13 at the user's request; before, any active user could): a handler gets 403, and a missing or unknown `X-User` 401, and nothing is stored. Handlers still see every request. The Requests page hides the upload and simulated-email controls from handlers; the demo email endpoint itself stays without an acting user, because it stands in for an outside mailbox. (Until step 7 the uploader was the raw header, or `anonymous`.)
- **Residual risk of DEC-8:** the process is started inside the transaction. If the commit itself fails after a successful start, a process instance exists without a saved request. The workers must treat an unknown `requestId` as a no-op, which is covered in step 5. Production uses the outbox instead (DEC-8).
- **Demo duplicates:** re-sending the sample CSV under a new Message-ID creates a new request, with its claims flagged `duplicate_of` the earlier ones (R-1.3). A repeated Message-ID creates nothing.

## DEC-13 Worker details (step 5)
- **Thin adapters, transactional services.** Each `@JobWorker` passes the job key and variables to `DecisionService` or `RequestLifecycleService`, whose methods are `@Transactional`. If a worker throws, the transaction rolls back and the starter fails the job, so it is retried and then becomes an incident (O-2).
- **Idempotency marker without aborting the transaction.** The `claim_event` row is written first with `insert … on conflict on constraint claim_event_job_uk do nothing`. If 0 rows are inserted, the job already ran, so it's a no-op. A caught unique-key exception would leave the Postgres transaction aborted, so we don't use one.
- **Exact revert.** The `DECISION_RECORDED` payload stores the claim's state before the decision: status, decision, reason, decided-by and decided-at. `revert-decision` restores exactly that state. If the claim has no recorded decision, it changes nothing and writes no audit row.
- **Unknown `requestId` is a no-op** (the residual risk in DEC-12). A claim that is not part of the request means inconsistent data, so the worker throws and the job becomes an incident. So does a decision other than APPROVED or REJECTED.
- **Request status:** `record-decision` moves the request to `AWAITING_APPROVAL`, from `TRIAGE` or `IN_VERIFICATION` only. It does this with a targeted update, so parallel multi-instance jobs can't overwrite each other. Recording only starts once every verification child has finished.
- **Claims at the end:** `mark-request-cancelled` (R-3.3) **and** `mark-request-rejected` (R-3.2) set every open claim to `CANCELLED`, each with a `CANCELLED` audit event. That way no claim of a closed request stays `RECEIVED`.
- **Tests:** the path CPT classes turn off the real workers (`camunda.client.worker.defaults.enabled=false`), so only their mocks take jobs. `ClaimRequestWorkersProcessTest` runs the real workers end to end.
- **Request status changes** are audited too. This was a gap at first; DEC-14 closes it.

## DEC-14 Request status audit (`request_event`)
- **Decision:** Flyway V2 adds `request_event (request_id, from_status, to_status, actor, job_key, created_at)`, with unique `(request_id, to_status, job_key)`. Only `claims.RequestStatusService` writes it.
- **One door for status changes.** `ClaimRequest.applyStatus` is package-private, so code outside the `claims` package can't change a request's status without writing the audit row. The compiler enforces this, so we don't need a convention or a review check.
  - `received(request, actor)`: the creation row (`null → RECEIVED`). The actor is the sender or uploader.
  - `change(request, to, actor, jobKey)`: for a loaded request. The audit row is inserted first with `on conflict do nothing`, then the status is set (O-2). If the request is already in `to`, nothing changes.
  - `changeIfIn(ref, from, to, actor, jobKey)`: for parallel multi-instance jobs such as `record-decision`. It locks the row and re-checks the status in one statement (`with … for update … update … returning` the old status). Exactly one job wins and writes the row. This is tested with two concurrent jobs.
- **What each guard protects in `record-decision`.** Two mechanisms, each for a different failure:
  - *Retries and redeliveries* of one job keep its job key. The `claim_event` marker (unique on claim and job key) stops them before the status change. If the first attempt is still in flight, the retry's insert waits on the unique index, then does nothing.
  - *Parallel instances* (one job per claim, each with its own key) all try to move the same request. A key that includes the job key can't stop that; the guarded update does. The winner holds the row lock until commit, and the others re-check the status and change nothing.
  - So `request_event_job_uk` isn't load-bearing here, and `changeIfIn` ignores its insert result. It matters for `change()` (finalize, reject, cancel), and it's a backstop against duplicate rows.
  - The explicit `for update` is only there to capture `from_status`, because `update … returning` gives new values only. A plain `update … where status = any(?)` is just as race-safe, since Postgres re-checks the condition after waiting for the row.
- **Who appears as actor:** the sender or uploader for receipt, `system` for intake's move to triage and for every worker, and later the admin for triage completion (step 7).
- **Test fixtures** set status with plain SQL, so the audit assertions see only the rows written by the code under test.
- **Production:** the same table. Add a request-history view in the UI and keep the table if the audit has to be exported.

## DEC-15 Notification details (step 6)
- **Storage and email** (`notifications.NotificationService`):
  - The `notification` row is the idempotency marker: `insert … on conflict on constraint notification_uk do nothing` on `(recipient, type, task_key)` (O-2).
  - The email goes out only when the row is new, so a retried job never emails twice. No transaction spans the call, so the row is committed before the email is sent.
  - An email failure is logged and swallowed. A user missing from `app_user` (or inactive) gets the in-app row without an email.
  - Candidate group `claims-admins` means every active `ADMIN` in `app_user`. It's the only group in the BPMN; any other group has no members and logs a warning.
- **`task-notify` (R-4):**
  - `creating` notifies each member of the task's candidate groups (`TASK_CREATED`). `assigning` notifies the new assignee (`TASK_ASSIGNED`); unassigning notifies nobody.
  - An assignee set at creation is left to `assigning`: Camunda fires it on creation too, so the assignee is told once. `NotificationsProcessTest.assignedTaskNotifiesAssigneeOnce` checks this against the real engine.
  - `task_key` is the user task key, taken from the listener job.
- **SLA workers (R-7, R-7.1):**
  - The breached task is looked up with Camunda's user-task search (`ActiveUserTasks`: open task in the job's process instance; each instance has at most one). Its assignee is the **current** one: on "Review claim manually" that's the admin, not the `assignee` variable, and a reassigned task notifies its new holder. Its key is the `task_key`, so each breach notifies each person once.
  - If no open task is found, the `assignee` variable and the job key are used, with a warning. A search failure throws, so the job is retried and then becomes an incident.
  - Recipients are de-duplicated: an admin who is also the assignee gets one notice.
  - `notify-sla-breach` also sets `claim.sla_breached` (R-7: "flagged as breached"). The outcome-approval SLA has no claim, so it refers to the request and flags nothing.
- **`ref`** is the claim id for claim tasks, otherwise the request reference.
- **Polling:** `GET /api/notifications?afterId=` returns the `X-User`'s rows with a higher id, oldest first, at most 100 per call. Since step 7 the user is resolved through act-as (DEC-16).
- **Known limit:** reassigning a task A → B → A doesn't notify A the second time, because `(A, TASK_ASSIGNED, task)` already exists. A already saw that task once; accepted for the MVP. Production: key assignment notices by the listener job key instead.
- **Not in step 6:** marking notifications read (`read_at` stays null until the bell UI needs it), and auditing assignment changes under O-1 (still open; see DEC-16).

## DEC-16 Tasks facade and act-as details (step 7)
- **Act-as (DEC-5 made concrete):** a `CurrentUser` controller parameter is resolved from `X-User` against active `app_user` rows. A missing or unknown user is **401**; admin-only actions call `requireAdmin()` and get **403**. The polling and upload endpoints use it too; the uploader is the acting user, and must be an admin (DEC-12).
- **Engine access** goes through `TaskEngine` (`CamundaTaskEngine` in production, a mock in service tests). Camunda errors map to 404 / 409 / 503. Task lists come from Camunda's user-task search plus each task's `requestId` / `claimId` variables (one variable search per task: fine at demo volume; production would add paging or keep the link in Postgres).
- **Visibility (R-6, DEC-7):** My tasks = tasks assigned to me, plus, for admins, unassigned `claims-admins` tasks. All tasks = every open task, admins only. Task detail returns the request and all its claims (with each type's default SLA, for the triage form); handlers can open only their own tasks.
- **Claim and reassign:** admins claim unassigned group tasks (409 if someone else holds it; claiming your own is a no-op). Only admins reassign, and only to an active handler or admin (R-3.1). Reassigning a verification task updates `claim.assignee`. Both go through `TaskService.changeAssignee`, the single place an assignment changes.
- **Completion** needs the task to be assigned to the acting user (409 otherwise):
  - **Triage** (`TriageService`): validates every route before changing anything (claim belongs to the request and is open, one route per claim, AUTO or MANUAL, MANUAL needs an assignable user, SLA a positive ISO-8601 duration, defaulting to the type's). It then marks routed claims `ROUTED` and unrouted ones `CANCELLED` (`NOT_ROUTED`), each with a `claim_event` keyed by the triage task key, sets `triaged_by`, moves the request to `IN_VERIFICATION` (audited, actor = admin), flushes, and completes the task with `claimRoutes` and `triagedBy`, all in one transaction. If Camunda refuses, everything rolls back (as DEC-8). Unknown claim types use the GENERIC DMN and SLA (R-5.1). Each route holds IDs, routing fields and `ruleInputs` only (D-4).
  - **Verify / review:** `decision` APPROVED or REJECTED and a 1–1000 character reason; `decidedBy` is the acting user.
  - **Approve outcome:** no body.
- **Cancel (R-3.3):** admins only; 404 for an unknown request, 409 if already completed, rejected or cancelled. It publishes `RequestCancelled` with message id `cancel-<ref>` (a double click publishes once) and returns 202; the process finishes the cancellation.
- **Assignment audit: not built (decided 2026-12-13).** Status changes of requests (`request_event`) and claims (`claim_event`), and decisions recorded or reverted, are audited; the user decided that the assignment and reassignment steps between them don't need to be, unless a need arises. If it is needed later: (A) Camunda's own audit log, by enabling client operations (`camunda.data.audit-log.client.categories: [USER_TASKS]`), with the actor recorded as the backend's service client and 30-day default retention; or (B) an `assignment_event` table written by the `task-notify` listener (engine assignments) and by `TaskService.changeAssignee` (the single place an app assignment changes), with the acting user and previous assignee. B stays a contained change; history before it isn't backfilled.

## DEC-17 Frontend and read endpoints (step 8)
- **Read endpoints:** `GET /api/requests` lists the 100 most recent requests, newest first, with status and claim count, for any active user. `GET /api/users` lists active users, admins first.
- **`GET /api/users` needs no `X-User`:** see DEC-5 (risk accepted with act-as).
- **Pages:** hash routes (`#/requests`, `#/tasks`, `#/all-tasks`, `#/task/<key>`), so no router library. The dev server proxies `/api` to the backend on 8081, so no CORS setup.
- **Forms:** the triage form checks the same rules as `TriageService` (MANUAL needs an assignee, SLA above zero) for immediate feedback. The SLA is entered as a whole number and a unit (minutes, hours, days), with the type default shown in words ("Default: 8 hours"); the form builds the ISO-8601 duration the API takes, so admins never see ISO-8601. Assignee and candidate group are shown separately (task list columns, task page lines); the backend stays the authority. Routing no claims turns the button into "Reject request" (R-3.2). Claims set to "Don't route" are left out, so the backend cancels them.
- **People by name (U-1):** the UI shows display names ("Avery Admin"), never user ids, for assignees, senders, who decided a claim and reassign messages, using the list from `GET /api/users`. A sender who is not an app user (an email address, `system`) is shown as is. The API still carries user ids.
- **Notifications (R-4):** the bell polls every 5 s with `afterId`. "Unread" is the highest id seen, kept in the browser per user, because marking read on the server isn't in the plan.
- **Simulated email (DEC-9):** the button sends the claims of `samples/three-claims.csv` with a fresh Message-ID; "Resend last email" repeats the Message-ID to show duplicate detection (R-1.3).

## DEC-18 Job polling timeouts and Camunda's read lag (found by the smoke test, step 9)
- **Lost jobs:** each worker's job poll is held by the gateway for up to 10 s (`worker.defaults.request-timeout`), and the client gives up 1 s later (`request-timeout-offset`). Against the Compose stack the gateway sometimes answered more than 1 s late: all pollers failed together with `SocketTimeoutException: 11000 MILLISECONDS`. Jobs handed out in such a late answer stayed locked to nobody until the 5-minute job timeout. The smoke test saw `record-decision` stall for 5 minutes, and a `task-notify` listener leave a task stuck in `ASSIGNING`.
- **Fix:** `camunda.client.request-timeout-offset: PT10S`, so the client waits up to 20 s for a 10 s poll. Backstop: `camunda.client.worker.defaults.timeout: PT30S`, so a job still lost comes back in 30 s. Redelivery is safe because every worker is idempotent, and each handler takes milliseconds.
- **Evidence:** before, the backend log had 24 poll timeouts in 3 minutes and 1 of 3 smoke runs failed. After, the backend log (backend started separately, so its output could be read) had 0 poll timeouts over startup plus 5 smoke runs, and all 5 passed. (A first count of "0" read Playwright's output, which doesn't include the backend's log; it was redone this way.)
- **Not found:** why the gateway answers late. Camunda logs nothing at those moments and has spare memory. Job streaming (`stream-enabled`, gRPC push) would avoid long polls, but adds a second channel to run; not needed now.
- **Read lag:** task reads use Camunda's search API, fed by its exporter, so they lag a moment behind commands. A task is also briefly `ASSIGNING` (not listed) while its listener runs. After a claim or reassign, the task page reads again until the new assignee shows, treating a 404 on the way as "not yet". Completion checks the assignee on the same read side, so the page only offers the form once that check would pass.

## DEC-19 Code review of the branch (step 9): five fixes, three known limits
Decided 2026-12-12 with the user: fix five findings now, record three as known limits.

**Fixed (each test-first):**
- **Values too big for their column (R-1.2):** the CSV parser reports a too-long claim number, type, claimant name or reference, an amount of 10^12 or more, or one with more than 2 decimals as a **row error**. Before, the insert failed and the whole intake was a 500; Postgres would also have rounded extra decimals silently. Sender, subject, file name and content type are cut to their column size. A Message-ID longer than 512 characters is stored as `sha256:<hex>`, so duplicates are still recognised (cutting it could make two emails look alike).
- **Admin steps stay with admins (R-3, R-5.1, R-5.3):** triage, manual review and approving the outcome can only be assigned to admins (400 otherwise), and completing them needs the admin role (403), which also covers a task handed to a handler earlier. The UI offers only admins in "Reassign to…" for those tasks.
- **SLA notice after a reassignment (R-7):** reassigning a verification task records the reassigning admin as the claim's `assigned_by`. The SLA worker reads `assigned_by` from the claim and falls back to the `assignedBy` variable (which only knows the triaging admin).
- **Duplicates inside one file (R-1.3):** a claim repeated in the same request (same number and claimant reference) is flagged as a duplicate of its first occurrence, as earlier requests already were.
- **Lost SLA flag (R-7):** `Claim` uses Hibernate's `@DynamicUpdate`, so a save writes only the columns that changed. Before, a transaction that loaded the claim before the SLA worker set `sla_breached` wrote the old `false` back with its full-row update.

**Known limits (deferred):**
- **Task lists read at most 200 open tasks** (`CamundaTaskEngine.openTasks`) and filter them in memory, with one variable search per task. Past 200 open tasks, some tasks are missing from My tasks and All tasks. Production: filter by assignee or candidate group in the Camunda query, page through the results, and read the variables in one call.
- **The same email twice at the same moment:** intake checks the Message-ID, then inserts. Two concurrent copies can both pass the check, and the second fails on the unique `source_message_id` with a 500. A retry then gets the normal "duplicate" answer. Production (real mailbox): catch the unique violation and answer with the existing request, or insert the Message-ID first.
- **Triage completion with an ambiguous Camunda answer:** the routes are saved and the task completed in one database transaction. If Camunda completes the task but the answer is lost (timeout), the transaction rolls back while the process continues: claims stay RECEIVED and the request TRIAGE. This is the same kind of risk DEC-8 accepts for process start. Production: on a timeout, check the task's state before rolling back, or commit the routes first and let a worker move the status.

## DEC-10 BPMN layout done by hand in Desktop Modeler
- **Decision:**
  - The `bpmn-modeler` skill writes the semantic XML plus a coarse placeholder layout (one row per lane, straight edges), only so the files can be opened.
  - The user lays out the lanes once in Camunda Desktop Modeler.
  - After that, change mode edits the XML **including the diagram data (DI)**, placing new shapes next to their neighbours.
  - `lint.mjs` checks that every element has DI and that DI points only at real elements.
- **Why:** `bpmn-auto-layout` can't lay out pools or lanes. Writing our own layout engine isn't worth it for a 1.5-day MVP.

## DEC-20 UI restyle: the system is the source of truth (UI pack in `docs/ui/`)
- **Decision:** The frontend is restyled from `docs/ui/` (UI-SPEC, `tokens.css`, mockups), with no change to BPMN, DMN, workers, the schema, process variables or API contracts. Where the spec and the system disagree, the UI follows the system. Missing data is derived in the frontend where possible; otherwise the element is dropped (DEC-21). Built in slices following UI-SPEC section 9 (plan approved 2026-12-13).
- **How it's enforced:** `frontend/src/styles/tokens.css` is a copy of `docs/ui/tokens.css`, and a test fails if they differ. A second test fails on any hex, `rgb()` or `hsl()` colour in `frontend/src` outside that file.
- **Shell (slice 1):**
  - The dark side menu is a `navigation` named "Main". My tasks shows the acting user's open-task count, and All tasks is for admins only.
  - All tasks moved to `#/tasks/all`; the old `#/all-tasks` still works. A handler opening it sees "Only admins can see this page."
  - Notifications and My tasks are polled once by a shared `LiveProvider` (5 s, unchanged), so the bell, the menu badge and later screens read the same data.
- **Adapted to the system** (the UI pack was designed without the backend):
  - **No sender messages.** The system never contacts the sender, so the Reject dialog drops "The sender is informed" and the approve-outcome footnote drops "The sender is told the outcome".
  - **Every claim is routed (changed 2026-12-13).** Route to offers only Auto (rules) or a person, as R-3 says ("each claim" to automatic or manual verification). An earlier "Don't route (cancel claim)" option was removed: it cancelled a claim without recording a reason, and it overlapped with rejecting at verification. A suspected duplicate now goes to verification and is rejected there, with a written reason in the audit log. Routing none is still possible only through Reject whole request (R-3.2). `TriageService` still accepts a partial set of routes and cancels the rest, but the UI no longer sends one. The "Not routed" labels stay, for claims cancelled before this change.
  - **Auto rows show an SLA.** Instead of "—", they show the default SLA "if rules need review", because the manual-review task runs on that claim's SLA.
  - **SLA units:** minutes, hours and days. The demo's SLA-breach step uses 1 minute.
  - **Upload limit:** "up to 10 MB" (the backend limit), not 5 MB.
  - **"Verifying", without n/N.** Decisions are recorded only after every verification of the request finishes, so there's no per-claim progress to count.
  - **No "Needs review" badge.** INCONCLUSIVE is never stored, so that DecisionBadge value never shows. "After rules were inconclusive" is derived instead: an AUTO route decided by a person rather than `system`.
  - **"Routed by {triagedBy}"** replaces "Assigned to you by X". The assigner isn't exposed and changes on reassignment. The SLA banner says "the admin who assigned it" instead of a name.
  - **Cancel is admin-only.** Handlers don't see the button.
  - **Manual review is an admin page.** It's assigned to the admin who routed the claim.
  - **SLA-breach times** come from the viewer's own SLA_BREACH and TRIAGE_OVERDUE notifications for that task. Claims use `slaBreached` as the authoritative flag. A decided claim with `slaBreached` counts as decided late.
  - **Derived in the frontend:** task claim counts are joined from `GET /api/requests` by reference. Request paging ("Showing 20 of N", Load more) works over the latest 100 the API returns. Filter counts are computed in the browser. Triage 400s are mapped to rows by their `Claim <id>:` prefix.
  - **Read state stays in the browser** (DEC-17), per notification id. From the notifications slice on, an item is marked read when clicked or with Mark all read, not just by opening the bell.
  - **Triage (slice 5):**
    - Rejecting is only done through "Reject whole request…", with a confirmation. Before, the submit button changed its label to "Reject request".
    - The duplicate flag names the earlier claim's number when that claim is in the same request, and says just "Possible duplicate" otherwise. `duplicateOf` is an internal id, which means nothing to a user.
    - A 404 when completing means someone else completed the task meanwhile, because the facade only lists open tasks. It gets the same "Back to my tasks" banner as a 409. Usernames in backend messages are shown as display names.
    - Reassigning asks for confirmation on every task page, not only triage, because the control is shared.
    - "Task n of N · Next" in the breadcrumb follows the My tasks order (unclaimed first, then your own; each breached first, then oldest). It's left out when the task isn't in your My tasks list, for example another admin's task.
  - **Verify and review (slice 6):**
    - The title is the claim's description, or the claimant's name when there's no description.
    - "N days before the request" uses `receivedAt` from `GET /api/requests`, and is left out when the request isn't among the latest 100.
    - In the Request panel, other claims show their assignee, "Rules" for an Auto route, or "Not routed" for a cancelled claim, plus an SLA badge from `slaBreached`. Decisions aren't shown, because none is stored before every verification has finished.
    - The SLA banner gives the breach time only when the viewer has the matching SLA_BREACH notification.
    - After submitting, a toast says "Approval submitted for CN-…" (or "Rejection"), and the page returns to My tasks.
  - **Approve outcome (slice 7):**
    - "Decided by" shows "Rules" for `system`. The second line says "SLA breached" for a decided claim with `slaBreached`, or "After rules were inconclusive" for an Auto route that a person decided.
    - Claims that weren't routed at triage are left out of the table and listed in one muted line.
    - The revert count is the number of recorded decisions, and one decision reads "reverts the 1 recorded decision". Otherwise the wording is the spec's.
    - The footnote says "Approving completes the request and records the outcome counts." The spec's version promised the sender would be told, which the system never does.
    - Cancel uses the existing cancel endpoint. The toast says decisions are reverted once the process has finished, because compensation runs asynchronously.
    - A failed claim or reassign now shows a banner on every task page. Since slice 5, the new pages had shown nothing.
  - **Notifications panel (slice 8):**
    - Read state is stored in the browser, under `claims.readNotifications.v2.<user>`: "read up to" the newest notification seen at Mark all read (its id **and** time), plus the clicked items as "id@time". Opening the panel doesn't mark anything read: clicking an item or "Mark all read" does. *Changed 2026-12-14 (bug fix):* the first version tracked ids only, so after a database reset (ids start again from 1) new notifications counted as already read: no count, an empty Unread tab, though the sound still played. Times are newer after a reset, so they now show as unread. Read state saved by the id-only version is ignored, so items read before show as unread once.
    - Titles come from the type: "New task for your group" (no group name, because the notification doesn't carry one), "Assigned to you", "SLA breached", "Triage overdue". The second line is the API message plus the request reference.
    - The SLA tab shows SLA_BREACH and TRIAGE_OVERDUE. The panel lists the 50 most recent; "See all notifications" isn't built (DEC-21).
  - **States (slice 9):**
    - Polling never resets what the user is doing. Task pages load once, and only the shared notifications, tasks and requests polls run; form state lives in components that stay mounted. Tests advance the poll timer and check that triage choices, an SLA being edited, a decision and its reason, the Requests filter, and rows loaded with Load more all survive a refresh.
    - A failed poll keeps the last rows on screen and adds an error banner with Retry. The skeleton only shows on first load.
    - Error states with Retry now cover My tasks (it showed a skeleton forever when the poll failed) and the app's first load of users.
    - A task the user may not open (403) says "You don't have access to this task. It belongs to someone else." with a link back, and no Retry. The spec's 403 text, "Only admins can see this page.", stays on All tasks.
    - New rows fade in briefly. The fade is switched off with `prefers-reduced-motion`.
  - **Sortable columns (slice 10, added at the user's request on 2026-12-13):**
    - Requests, All tasks, both My tasks groups, and the triage table sort by clicking a column header: ascending first, then descending. The active header carries `aria-sort`; the arrow is drawn with CSS, so the header text stays the label.
    - Each table keeps its own order until a header is clicked: Requests newest first, task lists breached first then oldest, triage in upload order. Sorting is in the browser, over the rows the API returned (the latest 100 requests), and applies before filters and paging.
    - People sort by display name; text sorts naturally ("C-9" before "C-10") and ignores case; empty values go last either way. "Age" sorts youngest first; "Created" oldest first.
    - Each My tasks group sorts on its own. The breadcrumb's "Task n of N · Next" keeps the default My tasks order.
    - Sorting the triage table only reorders rows; routes, SLA edits and selections stay with their claim.
  - **Notification sound (added 2026-12-13 at the user's request):**
    - A short two-note chime made with the Web Audio API (no audio file). It plays only for notifications that need the user to act: Assigned to you, SLA breached, Triage overdue. "New task for your group" stays silent, because every admin gets one for every request.
    - Only notifications that arrive while the page is open chime. The backlog loaded on opening the app or switching Acting as is silent: polling counts as caught up once a poll returns fewer than the API's 100. Several arrivals in one poll give one chime. It also plays when the tab is in the background.
    - On by default; "Sound on / Sound off" in the notifications panel header (`aria-pressed`), remembered per browser under `claims.notificationSound`.
    - Browsers allow sound only after the user clicks or types on the page, so audio is unlocked on the first click or key; until then the chime is skipped silently. Sound is never the only signal: the bell's count and label are unchanged.
  - **Task list affordances (fix after review, 2026-12-13):** task names in the task tables use the link colour (underlined on hover and focus), and rows highlight on hover, so it is clear they open the task. Under a collapsed Unclaimed group, "Showing 3 of N" sits next to an outlined "Show N more" button with a chevron and `aria-expanded`, replacing the borderless ghost button that was easy to miss.

## DEC-21 UI elements left out: each needs a backend change
- **Decision:** These UI-SPEC elements aren't built, because the API doesn't return the data and API contracts are out of scope for the restyle (DEC-20). Each lists the change that would enable it.
- **SLA "Due in 3h", due-soon warning, sorting by due time:** needs `slaDueAt` (or the route's `slaDuration`) on task list items and `ClaimView`.
- **"Breached" filter in All tasks, and breach state on other users' tasks:** needs `slaBreached` on task list items. The viewer's notifications only cover their own tasks.
- **Requests "N SLA breaches" line:** needs `slaBreachCount` on `RequestSummary`.
- **"Verifying n of N":** needs per-request verification progress, for example the count of completed verify tasks. Decisions are stored only at the end (DEC-20).
- **Audit link on finished requests:** needs an audit endpoint over `claim_event` and `request_event`.
- **Claim number on verify and review task rows:** needs `claimNumber` on task list items, which carry only the internal claim id.
- **"Assigned to you by X" with the exact assigner:** needs `assignedBy` on `ClaimView`.
- **"High amount" flag:** needs a configured threshold exposed by the API. The spec shows it only if the API provides it.
- **Server paging of requests beyond the latest 100:** needs a paged `GET /api/requests`.
- **"See all notifications" page and server-side read state:** needs a paged notifications endpoint and a mark-read endpoint.
- **409 naming who completed the task:** the API's conflict message doesn't say who, so the banner shows the API message instead.
