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
| Persistence | `@DataJpaTest` + Testcontainers Postgres | `./mvnw test` (Docker) | Unique constraints that make workers idempotent; roll-up queries |
| Intake | `RequestIntakeService` tests + MockMvc | `./mvnw test` | N claims created; duplicate Message-ID ignored; unparseable file still goes to triage; rollback when the process start fails; simulated-email endpoint exists only in the `demo` profile |
| REST | `@SpringBootTest` + MockMvc | `./mvnw test` | `X-User` role checks (403), triage validation (400), claim conflict (409), notification polling with `afterId` |
| Frontend components | Vitest + React Testing Library | `npm test` | Triage form rules (MANUAL needs an assignee; AUTO hides it) |
| E2E | **One** Playwright smoke test, written at the end | `npx playwright test` against the compose stack and apps | Upload → triage → verify → approve outcome → completed |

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

## Idempotency and failure cases
- Each worker is invoked twice with the same job key. The second call has no side effects: one audit row and one notification.
- `revert-decision` puts the claim back to its state before the decision and writes `DECISION_REVERTED`. Running it twice is a no-op.
- A worker throws a technical exception, so the job fails with retries decremented. The job's `retries` setting is 3.
- A failure in `LoggingEmailSender` inside `task-notify` still completes the job and still stores the in-app notification.

## Not tested
- Getters, setters and Spring configuration.
- Camunda internals.
- How the BPMN diagrams look visually. The lint script checks structure and that every element has diagram data.

## Commands
- `./mvnw test` in `backend/`. Needs Docker for CPT and Postgres.
- `node .claude/skills/bpmn-modeler/scripts/lint.mjs`
- `npm test` and `npx playwright test` in `frontend/`
