# Testing strategy

**Rule: test first.** Every slice follows these steps:
1. Write a failing test and run it to confirm it fails (red).
2. Write the minimum code that makes it pass (green).
3. Refactor.
4. Commit.

Every test names the requirement ID it proves (from `docs/REQUIREMENTS.md`), for example `@DisplayName("R-7: SLA breach notifies assignee and assigning admin")`.

## Pyramid

```
            /  E2E (Playwright)  \           ~5 scenarios: the demo script
           / Process (CPT) + REST/SSE  \     every BPMN path, every endpoint
          /  Unit: parsers, workers, DMN, UI  \   many, fast
```

| Layer | Tool | Runs with | Target |
|---|---|---|---|
| Unit: parser, validators, roll-up logic | JUnit 5 + AssertJ | `./mvnw test`, no Docker needed | 90% line coverage on `intake` and `claims` domain code |
| Unit: workers | JUnit 5 + Mockito | `./mvnw test` | Every outcome, plus the idempotent repeat |
| DMN | Camunda Process Test (CPT) decision evaluation | `./mvnw test` (Docker) | Every rule row, plus the INCONCLUSIVE fallthrough |
| **Process paths** | **CPT** (`camunda-process-test-spring`, Testcontainers) | `./mvnw test` (Docker) | **Every path through the BPMN**: each gateway branch, each boundary event, each end event |
| Persistence | `@DataJpaTest` + Testcontainers Postgres | `./mvnw test` (Docker) | Unique constraints that make workers idempotent; aggregation queries |
| Email intake | GreenMail JUnit 5 extension | `./mvnw test` | Poll → request created; duplicate Message-ID ignored |
| REST / SSE | `@SpringBootTest` + MockMvc / WebTestClient | `./mvnw test` | Authorisation per role, validation errors (400/409), SSE push and `Last-Event-ID` replay |
| Frontend components | Vitest + React Testing Library | `npm test` | Triage form rules, verify form, bell count |
| E2E | Playwright against `docker compose up` + apps | `npx playwright test` | The demo script |

## Process test catalogue (written before the BPMN)

| Test | Proves |
|---|---|
| `triageCreatedForAdminGroup` | R-2, R-4. The triage task has candidate group `claims-admins`. The `task-notify` listener job is created. |
| `emptyRoutesRejectsRequest` | R-3.2. Default flow leads to end event "Request rejected". |
| `fansOutOneVerificationPerClaim` | R-3, R-5. Three routes give three child instances. |
| `autoApprovedRecordsDecision` / `autoRejected…` | R-5.1. DMN result leads to `record-decision`. |
| `autoInconclusiveGoesToAdminReview` | R-5.1. Default flow leads to a review task assigned to `assignedBy`. |
| `rulesErrorGoesToAdminReview` | R-5.1. Error boundary `RULES_ERROR`. |
| `manualTaskAssignedToChosenUser` | R-3. `assignee` is taken from the route. |
| `unknownModeGoesToAdminReview` | Default flow on the mode gateway (bad data). |
| `verificationSlaBreachNotifiesButKeepsTask` | R-7. Clock moved past `slaDuration`: `notify-sla-breach` runs once, and the user task is still active. |
| `triageSlaBreachNotifiesAdmins` | R-7.1 |
| `allClaimsDecidedFinalizesRequest` | R-5.3. `finalize-request` runs after the multi-instance step completes. |
| `cancelMessageTerminatesChildren` | R-3.3. The event subprocess runs, and the child instances are terminated. |

## Idempotency and failure cases
- Each worker is invoked twice with the same job key. The second call has no side effects: one audit row and one notification.
- A worker throws a technical exception, so the job fails with retries decremented. The job's `retries` setting is 3.
- An SMTP failure inside `task-notify` still completes the job and still stores the in-app notification.
- Process start fails after the request is saved: the outbox retry starts it once.

## Not tested
- Getters, setters and Spring configuration.
- Camunda internals.
- How generated BPMN diagrams look visually; the lint script covers structure instead.

## Commands
- `./mvnw test` in `backend/`. Needs Docker for CPT and Postgres.
- `node .claude/skills/bpmn-modeler/scripts/layout-and-lint.mjs --check`
- `npm test` and `npx playwright test` in `frontend/`
