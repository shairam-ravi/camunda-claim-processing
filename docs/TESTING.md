# Testing strategy (MVP)

**Rule: test first.** Every slice follows these steps:
1. Write a failing test and run it to confirm it fails (red).
2. Write the minimum code that makes it pass (green).
3. Refactor.
4. Commit.

Every test names the requirement ID it proves (from `docs/REQUIREMENTS.md`), for example `@DisplayName("R-7: SLA breach notifies assignee and assigning admin")`.

## Pyramid

```
              /  E2E  \                 1 Playwright smoke test, written last
             / Process (CPT) + REST \    every BPMN path, both compensation cases
            /  Unit: parser, workers, DMN, triage form  \   many, fast
```

| Layer | Tool | Runs with | Target |
|---|---|---|---|
| Unit: CSV parser, validators, roll-up | JUnit 5 + AssertJ | `./mvnw test`, no Docker needed | Every parsing rule and error path |
| Unit: workers | JUnit 5 + Mockito | `./mvnw test` | Every outcome, plus the idempotent repeat |
| DMN | CPT decision evaluation | `./mvnw test` (Docker) | Every rule row, plus the catch-all INCONCLUSIVE row |
| **Process paths** | **Camunda Process Test** (`camunda-process-test-spring` 8.10.13, runtime from **Testcontainers**) | `./mvnw test` (Docker) | **Every path through the BPMN**: each gateway branch, each boundary event, each end event, both compensation cases |
| Persistence | `@DataJpaTest` + Testcontainers Postgres | `./mvnw test` (Docker) | Unique constraints that make workers idempotent; roll-up queries; an SLA flag set by the worker survives a concurrent save of the claim (`ClaimConcurrentUpdateTest`) |
| Intake | `RequestIntakeService` tests + MockMvc | `./mvnw test` | N claims created; duplicate Message-ID ignored; unparseable file still goes to triage; values too big for their column are row errors and long headers are shortened (no 500); duplicates inside one file flagged; rollback when the process start fails; simulated-email endpoint exists only in the `demo` profile |
| REST | `@WebMvcTest` + MockMvc (`TaskControllerTest`, `NotificationControllerTest`, `IntakeControllerTest`, `ReadEndpointsTest`); service rules in `TaskServiceTest` and `TriageServiceTest`, read queries in `RequestQueriesTest`, all against Postgres | `./mvnw test` | `X-User` missing or unknown (401, upload included), role checks (403), triage validation (400), claim conflict (409), unknown task (404), engine down (503), notification polling with `afterId`, request list newest first, user list open without `X-User` |
| Frontend components | Vitest + React Testing Library (`triage.test.ts`, `TriageForm.test.tsx`, `TaskPage.test.tsx`, `TaskList.test.tsx`, `NotificationBell.test.tsx`) | `npm test` | Triage form rules: MANUAL needs an assignee and AUTO hides it; SLA entered as a whole number and unit, sent as ISO-8601, type default shown in words; assignee and group shown separately; the notification list closes on Escape and outside clicks; routing nothing rejects the request; duplicate flag and type default SLA shown. Task page waits for Camunda's read side after claim and reassign (DEC-18) |
| E2E | **One** Playwright smoke test (`frontend/e2e/smoke.spec.ts`), written at the end | `npx playwright test` with the Compose stack up; it starts the backend (`demo` profile) and the dev server, or reuses running ones | Upload → triage (claim, MANUAL to handler1) → verify as handler1 → approve outcome → request COMPLETED, 1 approved |

## Process test catalogue (written before the BPMN)

| Test | Proves |
|---|---|
| `triageCreatedForAdminGroup` | R-2, R-4. The triage task has candidate group `claims-admins`. The `task-notify` listener job is created. |
| `emptyRoutesRejectsRequest` | R-3.2. Default flow leads to end event "Request rejected". |
| `fansOutOneVerificationPerClaim` | R-3, R-5. Three routes give three child instances. |
| `autoApprovedReturnsDecision` / `autoRejected…` | R-5.1. The DMN result is returned to the parent as `{decision, reason, decidedBy:"system"}`. |
| `autoInconclusiveGoesToAdminReview` | R-5.1. Default flow leads to a review task assigned to `assignedBy`. |
| `manualTaskAssignedToChosenUser` | R-3. `assignee` is taken from the route. |
| `unknownModeGoesToAdminReview` | Default flow on the mode gateway (bad data). |
| `verificationSlaBreachNotifiesButKeepsTask` | R-7. Clock moved past `slaDuration`: `notify-sla-breach` runs once, and the user task is still active. |
| `triageSlaBreachNotifiesAdmins` | R-7.1 |
| `recordsEachDecisionThenAwaitsOutcomeApproval` | R-5.3. `record-decision` runs once per result, then "Approve request outcome" is assigned to `triagedBy`. |
| `approvedOutcomeFinalizesRequest` | R-5.3. `finalize-request` runs, then end event "Request completed". |
| **`cancelDuringOutcomeApprovalRevertsRecordedDecisions`** | R-3.3. The compensation handler `revert-decision` runs **once per claim**, then "Mark request cancelled" runs and the process ends at "Request cancelled". |
| **`cancelDuringVerificationTerminatesChildrenWithoutCompensation`** | R-3.3. The children are terminated, and `revert-decision` **never** runs, because nothing was recorded. |

The tests above use mocked workers only: their Spring context sets `camunda.client.worker.defaults.enabled=false`. `ClaimRequestWorkersProcessTest` runs the **real** step-5 workers through the same BPMN against Postgres:

| Test | Proves |
|---|---|
| `recordsDecisionsThenFinalizes` | R-5.3, O-1. Each decision is in the `claim` row with a `DECISION_RECORDED` event. The request is `AWAITING_APPROVAL`, then `COMPLETED` with counts. |
| `cancelDuringOutcomeApprovalRevertsDecisionsInDatabase` | R-3.3. Compensation leaves 3 `DECISION_REVERTED` events and the decisions cleared. The claims and the request are `CANCELLED`. |
| `emptyTriageRejectsRequest` | R-3.2. The request is `REJECTED`. |
| `technicalFailureBecomesIncident` | O-2. The worker throws, the job is retried, then an incident is raised. Nothing is recorded. |

`NotificationsProcessTest` runs the **real** step-6 notification workers through the same BPMN, moving the clock past the SLAs. Notifications are read from Postgres:

| Test | Proves |
|---|---|
| `triageTaskNotifiesAdmins` | R-2, R-4. The triage task gives `TASK_CREATED` to every active admin, once each. |
| `assignedTaskNotifiesAssigneeOnce` | R-4. A task created with an assignee gives that user exactly one `TASK_ASSIGNED` (Camunda fires `assigning` on creation too), referring to the claim. |
| `verificationSlaBreach` | R-7. `SLA_BREACH` for the handler and the assigning admin; `claim.sla_breached` is set; the task stays open. |
| `reviewSlaBreachUsesCurrentAssignee` | R-7. On "Review claim manually" the current assignee (the admin) is notified, not the handler in the `assignee` variable. |
| `overdueTriageNotifiesAdmins` | R-7.1. `TRIAGE_OVERDUE` for every admin; the triage task stays open. |

`TasksProcessTest` drives the step-7 tasks facade end to end: real intake, Camunda, workers and DMN. Task lists come from Camunda's search, which trails the engine slightly, so reads are awaited (up to 30 s):

| Test | Proves |
|---|---|
| `fullRoundTrip` | R-2, R-3, R-5, R-5.3. An admin claims and completes triage (one MANUAL, one AUTO route); the handler rejects the manual claim; the GENERIC rules approve the 45 EUR claim; the admin approves the outcome; the request is `COMPLETED` with counts 1/1. |
| `reassignMovesTask` | R-3, R-6. A reassigned verification task leaves handler1's list, appears in handler2's, and the claim's assignee follows. |
| `cancelDuringVerification` | R-3.3. Cancelling through the facade ends the open work; the request and both claims are `CANCELLED`. |

`NotificationsProcessTest` waits up to 30 s per assertion (CPT default: 10 s). The real workers start polling before the test runtime is ready, and their first long-poll hangs until its 11 s socket timeout, which can outlast the default wait on the class's first test. The assertions themselves are unchanged.

## Idempotency and failure cases
- Each worker is invoked twice with the same job key. The second call has no side effects: one audit row and one notification.
- `revert-decision` puts the claim back to its state before the decision and writes `DECISION_REVERTED`. Running it twice is a no-op.
- Every request status change writes one `request_event` row: intake (receipt, triage), `record-decision`, finalize, reject and cancel. A repeated job writes none. Two parallel `record-decision` jobs write exactly one `AWAITING_APPROVAL` row (`DecisionServiceTest.parallelRecordsAuditOnce`).
- A worker throws a technical exception, so the job fails with retries decremented. The job's `retries` setting is 3.
- A failure in `LoggingEmailSender` inside `task-notify` still completes the job and still stores the in-app notification (`NotificationServiceTest.emailFailureStillStores`).
- The same notification twice stores one row and sends one email (`NotificationServiceTest.repeatIsNoOp`). A Camunda search failure in an SLA worker propagates, so the job is retried (`NotificationWorkersTest.searchFailurePropagates`).

## Known log noise: "Expected to handle request, but an unexpected error occurred"
CPT runs log this line at ERROR from the Camunda container (logger `tc.camunda`), with no stack trace. **It is harmless:** it comes from CPT's cleanup between tests, never from a test's own work.

- **Cause:** after each test, CPT **purges the cluster** to reset the runtime for the next test. The broker logs `Cluster purge detected, cancelling all pending job activation requests across N job types`. Those long-polling job activation requests belong to the job workers that are still open: the CPT mocks and, in `ClaimRequestWorkersProcessTest` and `NotificationsProcessTest`, the real workers. Cancelling them in the middle of a request is reported by the gateway as an "unexpected error", one line per cancelled request. The client then just polls again against the fresh cluster.
- **Evidence** (2026-12-12, full `./mvnw test` run plus a `ClaimRequestProcessTest` run on the commit before step 5):
  - Every purge was followed by **exactly N** such lines, where N is the number of job types it cancelled (0, 2, 8 or 9).
  - All 184 lines fell between a purge with N > 0 and the cluster coming back up. None appeared at any other time.
  - *Refined after step 6:* the count is one line per cancelled **request**, not per job type; the two matched only while each type had one worker. In `ClaimRequestWorkersProcessTest` the three notification types now have two workers each (CPT mock and real worker), so each purge reports 9 job types and is followed by 12 lines. Across the full step-6 run, 168 lines; all 168 fell inside purge windows (156 job types + 12 second workers).
  - The lines occur with mocked workers only, so they predate the real workers.
  - All tests pass.
- **Limit:** the container logs no stack trace, so we can't see the exception class. The conclusion rests on the exact timing and the one-to-one count.
- **When it would matter:** the same line *during* a test, outside a purge window, or together with a failing test. To check, see whether the line comes right after a `Cluster purge detected … across N job types` line, and expect one line per open worker on those types.

## Not tested
- Getters, setters and Spring configuration.
- Camunda internals.
- How the BPMN diagrams look visually. The lint script checks structure and that every element has diagram data.

## CI

`.github/workflows/ci.yml` runs on every pull request into `master`, every push to `master`, and by hand (Actions → CI → Run workflow). A newer push cancels a run still going on the same branch.

| Job | What it runs |
|---|---|
| `frontend` | `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, and the setup-script tests (`node --test scripts/setup.test.mjs`), which also check that Docker Compose publishes ports on 127.0.0.1 only |
| `bpmn-lint` | the `bpmn-modeler` lint; any error fails the job |
| `backend` | `./mvnw -B test` (Docker is available on the runner for Testcontainers); test reports are uploaded on failure |
| `e2e` | after the other three pass: `node scripts/setup.mjs` (random throwaway `infra/.env`, dependencies, Compose stack, waits for Camunda), Chromium with its system libraries, then the Playwright smoke test. In CI the backend log is part of the job output; traces and Compose logs are uploaded on failure |

No secrets are stored in GitHub. Branch protection on `master` requires all four jobs to pass before a pull request can be merged.

## Commands
- `./mvnw test` in `backend/`. Needs Docker for CPT and Postgres.
- `node .claude/skills/bpmn-modeler/scripts/lint.mjs`
- `npm test` and `npx playwright test` in `frontend/`. Playwright needs `infra/.env` (from `infra/.env.example`) and `docker compose -f infra/docker-compose.yml up -d` first, and `npx playwright install chromium` once.
- **Smoke test stability:** run it repeatedly with `npx playwright test --repeat-each=5`. A failure that waits on a task or a decision usually means a lost job; look for `Failed to activate jobs` in the backend output (DEC-18).
  - Playwright's output does **not** include the backend's log. To read it, start the backend yourself with its output sent to a file; the test then reuses it.
  - **Windows:** stopping `mvnw spring-boot:run` can leave its Java process running on port 8081. The next run then reuses that dying server and fails with "Can't reach the backend: Bad Gateway". Before a run, check that port 8081 is free (`netstat -ano | findstr :8081`), and stop a leftover Java process.
