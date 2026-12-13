# Process specification & traceability

The `bpmn-modeler` skill generates and maintains this file. The source of truth for behaviour is `docs/REQUIREMENTS.md`.

## Processes
| Process id | File | Lanes |
|---|---|---|
| `claim-request` | `backend/src/main/resources/camunda/claim-request.bpmn` | Intake system · Claims admin · Request coordinator |
| `claim-verification` | `backend/src/main/resources/camunda/claim-verification.bpmn` | Verification engine · Claims handler · Claims admin |
| `auto-verify-generic` / `-insurance` / `-expense` | `backend/src/main/resources/camunda/*.dmn` | n/a (DMN, hit policy FIRST, catch-all row last) |

CPT classes: `ClaimRequestProcessTest` (CRP), `ClaimVerificationProcessTest` (CVP) and `AutoVerifyRulesTest` (AVR) run with mocked workers only (`camunda.client.worker.defaults.enabled=false`). `ClaimRequestWorkersProcessTest` (CRWP) runs the real step-5 workers against Postgres. `NotificationsProcessTest` (NTP) runs the real step-6 notification workers, with the clock moved past the SLAs. `TasksProcessTest` (TP) drives everything end to end through the step-7 tasks facade: real intake, engine, workers and DMN. All are in `backend/src/test/java/com/claimprocessing/process/`.

## Traceability
| Req | Behaviour (one line) | BPMN elements (ids) | CPT test | Job types | Status |
|---|---|---|---|---|---|
| R-2 | New request lands as a triage task for claims-admins | Event_requestReceived, Task_triageClaims | CRP.triageCreatedForAdminGroup | task-notify | done |
| R-4 | Every user task notifies its group or assignee | taskListeners (creating, assigning) on every user task | all CRP/CVP tests (listener jobs must complete); lint rule; NTP.triageTaskNotifiesAdmins, assignedTaskNotifiesAssigneeOnce; NotificationWorkersTest; NotificationServiceTest; NotificationControllerTest | task-notify | done |
| R-3 | Each claim is routed AUTO or MANUAL to a named user | Task_triageClaims → Task_verifyClaim (MI call activity), Gateway_verificationMode | CRP.fansOutOneVerificationPerClaim, CVP.manualTaskAssignedToChosenUser; TP.fullRoundTrip, reassignMovesTask; TriageServiceTest; TaskServiceTest | | done |
| R-3.1 | Only active handlers or admins can be assigned | n/a (backend): `AppUsers.isAssignable` in triage and reassign | TriageServiceTest.assigneeMustBeActiveUser; TaskServiceTest.reassignToInactiveUser | | done |
| R-6, U-1 | My tasks / All tasks (admins); act-as via `X-User`, 401 without a known user, 403 for admin-only actions | n/a (backend): `tasks` facade over Camunda user-task search, `actas` | TaskServiceTest (visibility), TaskControllerTest, NotificationControllerTest, ReadEndpointsTest, IntakeControllerTest | | done |
| R-3.2 | No routed claims → request rejected | Gateway_anyClaimsToVerify (default Flow_noClaims), Task_markRequestRejected, Event_requestRejected | CRP.emptyRoutesRejectsRequest; CRWP.emptyTriageRejectsRequest; RequestLifecycleServiceTest.markRejected | mark-request-rejected | done |
| R-3.3 | Cancel before recording → children terminated, nothing reverted | SubProcess_requestCancelled, Event_cancelRequested, Event_revertRecordedDecisions (no-op), Task_markRequestCancelled | CRP.cancelDuringVerificationTerminatesChildrenWithoutCompensation; RequestLifecycleServiceTest.markCancelled, markCancelledIsIdempotent | mark-request-cancelled | done |
| R-3.3 | Cancel after recording → every recorded decision reverted | Event_recordDecisionCompensation → Task_revertDecision (MI, isForCompensation) | CRP.cancelDuringOutcomeApprovalRevertsRecordedDecisions; CRWP.cancelDuringOutcomeApprovalRevertsDecisionsInDatabase; DecisionServiceTest.revertRestoresPreDecisionState, revertIsIdempotent, revertWithoutRecordedDecisionIsNoOp | revert-decision | done |
| R-5 | One verification subprocess per claim; it only decides (DEC-3) | claim-verification, Task_verifyClaim MI output → verificationResults | CRP.fansOutOneVerificationPerClaim | | done |
| R-5.1 | AUTO: DMN decides; inconclusive or unknown mode → admin review | Task_evaluateClaimRules, Gateway_autoResult, Gateway_toReview, Task_reviewClaim | CVP.autoApproved…, autoRejected…, autoInconclusiveGoesToAdminReview, unknownModeGoesToAdminReview; AVR.decisionTable (10 rows) | | done |
| R-5.2 | Manual decision APPROVED/REJECTED + reason | Task_verifyClaim, Task_reviewClaim → Gateway_verified | CVP.manualTaskAssignedToChosenUser; TP.fullRoundTrip; TaskServiceTest.verifyCompletion, verifyCompletionValidated | | done |
| R-5.3 | Record each decision, triaging admin approves the outcome, finalize | Task_recordDecision (MI), Task_approveOutcome, Task_finalizeRequest, Event_requestCompleted | CRP.recordsEachDecisionThenAwaitsOutcomeApproval, approvedOutcomeFinalizesRequest; CRWP.recordsDecisionsThenFinalizes; DecisionServiceTest.recordsDecision, invalidDecisionThrows; RequestLifecycleServiceTest.finalizeCompletesWithCounts | record-decision, finalize-request | done |
| R-7 | User-task SLA breach notifies assignee and assigning admin; task stays open | Event_verificationSlaBreached, Event_reviewSlaBreached, Event_outcomeSlaBreached → notify tasks | CVP.verificationSlaBreachNotifiesButKeepsTask, reviewSlaBreachNotifiesButKeepsTask; NTP.verificationSlaBreach, reviewSlaBreachUsesCurrentAssignee; NotificationWorkersTest | notify-sla-breach | done |
| R-7.1 | Triage SLA breach notifies the admin group | Event_triageSlaBreached → Task_notifyOverdueTriage | CRP.triageSlaBreachNotifiesAdmins; NTP.overdueTriageNotifiesAdmins | notify-overdue-triage | done |
| R-1.2 | Unparseable or zero-claim request still starts the process and reaches triage, flagged for review | n/a (backend): `claim_request.needs_review`, original file in `request_document` (DEC-11); same path as R-2 (Event_requestReceived → Task_triageClaims) | RequestIntakeServiceTest.unparseableStillGoesToTriage, emailWithoutCsvNeedsReview, partialRowsNeedReview; CsvClaimParserTest; CRP.emptyRoutesRejectsRequest covers the admin rejecting it | | done |
| R-1.3 | Duplicate email ignored; duplicate claim flagged | n/a (backend): unique `claim_request.source_message_id`, `claim.duplicate_of` | SchemaMigrationTest.sourceMessageIdUnique; RequestIntakeServiceTest.duplicateEmailIgnored, duplicateClaimFlagged; SimulatedEmailControllerTest.duplicateIs200 | | done |
| R-1, R-1.1, R-1.4 | Upload + simulated email through one intake path; generic claims; save + process start in one transaction | n/a (backend); starts Event_requestReceived with requestId, triageSla, outcomeSla | CsvClaimParserTest, RequestIntakeServiceTest (incl. processStartFailureRollsBack), IntakeControllerTest, SimulatedEmailControllerTest, SimulatedEmailDisabledTest | | done |
| O-1, O-2 | Decisions recorded/reverted and claim cancellations audited in `claim_event`; every request status change audited in `request_event`; assignments not audited, by decision (DEC-16); workers idempotent on the job key; unknown `requestId` is a no-op; technical failure → incident after 3 retries | n/a (backend): `claim_event` (claim_id, type, job_key), `request_event` (request_id, to_status, job_key) via `RequestStatusService` (DEC-13, DEC-14) | SchemaMigrationTest (incl. requestEventIdempotencyKey); RequestIntakeServiceTest.auditsReceiptAndTriage; DecisionServiceTest (recordIsIdempotent, awaitingApprovalAuditedOnce, parallelRecordsAuditOnce, unknownRequestIsNoOp, claimOfAnotherRequestThrows); RequestLifecycleServiceTest (finalizeIsIdempotent, statusChangesAudited, rejectAndCancelAudited, unknownRequestIsNoOp); WorkersTest.technicalFailurePropagates; CRWP.technicalFailureBecomesIncident, cancelDuringOutcomeApprovalRevertsDecisionsInDatabase | record-decision, revert-decision, finalize-request, mark-request-* | done (step 5); notification workers in step 6 |
| R-6, U-1 | Visibility, act-as | n/a (backend) | backend slice tests (step 7) | | planned |

"done (model)" means the process path is proven with a mocked worker, and the real worker comes in step 5 or 6.

## Job types
| Job type | Raised by | Worker class | Idempotency key |
|---|---|---|---|
| task-notify | task listeners (creating, assigning) on all user tasks | TaskNotifyWorker | notification (recipient, type, task_key = user task key) |
| notify-overdue-triage | Task_notifyOverdueTriage | SlaNotificationWorker | notification (recipient, type, task_key = open user task's key, else job key) |
| notify-sla-breach | Task_notifyVerificationSla, Task_notifyReviewSla, Task_notifyOverdueOutcome | SlaNotificationWorker | notification (recipient, type, task_key = open user task's key, else job key); `claim.sla_breached` is idempotent by nature |
| record-decision | Task_recordDecision (per result) | RecordDecisionWorker → DecisionService | claim_event (claim_id, DECISION_RECORDED, job_key); payload keeps the pre-decision state |
| revert-decision | Task_revertDecision (compensation, per result) | RevertDecisionWorker → DecisionService | claim_event (claim_id, DECISION_REVERTED, job_key); no recorded decision → no-op |
| finalize-request | Task_finalizeRequest | FinalizeRequestWorker → RequestLifecycleService | request status already COMPLETED → no-op |
| mark-request-rejected | Task_markRequestRejected | RequestStatusWorkers → RequestLifecycleService | status already REJECTED → no-op; claim_event (claim_id, CANCELLED, job_key) per claim |
| mark-request-cancelled | Task_markRequestCancelled | RequestStatusWorkers → RequestLifecycleService | status already CANCELLED → no-op; claim_event (claim_id, CANCELLED, job_key) per claim |

## Variables crossing the process boundary
- **Start (claim-request):** `requestId`, `triageSla`, `outcomeSla`.
- **Triage completion:** `claimRoutes[{claimId, mode, assignee, slaDuration, dmnDecisionId, ruleInputs{amount, currency, daysSinceIncident}}]`, `triagedBy`.
- **Into claim-verification** (input mappings only): `requestId`, `claimId`, `mode`, `assignee`, `assignedBy`, `slaDuration`, `dmnDecisionId`, `ruleInputs`.
- **Out of claim-verification:** `decision`, `reason`, `decidedBy`. These are collected in `verificationResults[{claimId, decision, reason, decidedBy}]`.
- **Verify/review task completion:** `decision`, `reason`, `decidedBy`.

## Change log
| Date | Req IDs | Change |
|---|---|---|
| 2026-12-12 | all | Create mode: both processes and 3 DMNs generated test-first (25 CPT tests green), placeholder DI. Awaiting one-time lane layout in Desktop Modeler. |
| 2026-12-12 | — | Lanes laid out by the user in Desktop Modeler (DI only). Lint 0 errors, 25 CPT tests green. Change mode from now on. |
| 2026-12-12 | R-1.2, R-1.3 | Backend-only trace rows added for `needs_review`, `request_document` and duplicate handling (DEC-11). No BPMN change. |
| 2026-12-12 | R-3.2, R-3.3, R-5.3, O-1, O-2 | Step 5: real workers for record-decision, revert-decision, finalize-request and mark-request-rejected/-cancelled (DEC-13). No BPMN change. |
| 2026-12-12 | R-3.2, O-1 | R-3.2 clarification (rejected → claims cancelled) recorded. `request_event` audit of request status changes (Flyway V2, DEC-14). No BPMN change. |
| 2026-12-12 | R-4, R-7, R-7.1 | Step 6: real task-notify, notify-sla-breach and notify-overdue-triage workers, notification storage with logged email, polling endpoint (DEC-15). New CPT class NotificationsProcessTest (NTP). No BPMN change. |
| 2026-12-12 | R-2, R-3, R-3.1, R-3.3, R-5.2, R-5.3, R-6, U-1 | Step 7: act-as and the tasks facade (lists, detail, claim, reassign, complete incl. triage, cancel), DEC-16. New CPT class TasksProcessTest (TP). No BPMN change. |
| 2026-12-12 | R-1, R-3, R-3.2, R-3.3, R-4, R-6, U-1 | Upload resolves the acting user (401 otherwise). Step 8: `GET /api/requests`, `GET /api/users` and the React frontend (DEC-17). No BPMN change. |
| 2026-12-12 | R-1.2, R-1.3, R-3, R-5.1, R-5.3, R-7 | Step 9: smoke test, client timeouts (DEC-18), code-review fixes (DEC-19): column-size row errors, admin-only admin steps, SLA notice to the reassigning admin, in-file duplicates, `@DynamicUpdate` on `Claim`. No BPMN change. |
