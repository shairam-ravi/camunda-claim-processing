# Requirements

## Original requirements
1. Request comes in either by email or a file upload. It can contain one or more claims.
2. Initially it will be landed into admin tasklist.
3. Then, admin can assign to different people, one case per person.
4. When a new task is created, an acknowledge notification goes out to the admin
5. The admin queue should trigger subprocesses for each new tasks created for the person.

## Clarified requirements & decisions
These IDs are stable. `docs/process-spec.md` traces each one to BPMN elements, workers and tests. To change behaviour, edit or add an item here, then run the `bpmn-modeler` skill.

### Platform
- **D-1** The workflow engine is Camunda 8 Self-Managed, latest stable 8.x, pinned in `infra/`.
- **D-2** Workers and the backend use Java 21 and Spring Boot. A custom tasklist UI is built; Camunda's own Tasklist app is not used by end users.
- **D-3** This is an interview demo, so licensing is out of scope.
- **D-4** Claim business data lives in Postgres. Process variables carry only IDs and routing fields.

### Intake
- **R-1** A claim request arrives by email (polled IMAP mailbox) or by file upload in the app. One request can contain one or more claims.
- **R-1.1** Claims are generic. Core fields are claim number, type, claimant name and reference, amount, currency, incident date and description. Type-specific fields go into a free-form `attributes` map, validated by a per-type schema.
- **R-1.2** A request that can't be parsed, or has zero claims, is still accepted and goes to triage, where the admin can add claims by hand or reject the request.
- **R-1.3** A duplicate email (same Message-ID) is ignored. A duplicate claim (same claim number and claimant reference) is flagged in triage and not rejected automatically.

### Triage (admin)
- **R-2** Every new request lands as one **Triage claims** task in the admin group's tasklist (`claims-admins`).
- **R-3** In triage, the admin routes **each claim** either to **automatic verification** or to **manual verification** by one named user. The person a claim is assigned to is responsible for verifying it.
- **R-3.1** Only active users with the handler or admin role can be assigned.
- **R-3.2** If the admin routes no claims, the request is rejected.
- **R-3.3** An admin can cancel a request at any time. All of its open verification work ends.

### Verification (one subprocess per claim)
- **R-5** Each routed claim starts its own verification subprocess. It is a service task (automatic) or a user task (manual), according to the admin's routing.
- **R-5.1** Automatic verification uses rules per claim type (DMN). If the result is inconclusive or the rules fail, the claim goes to manual review by the admin who triaged it.
- **R-5.2** A manual verification ends in APPROVED or REJECTED, with a reason.
- **R-5.3** When every claim in a request is decided, the request is completed with approved and rejected counts.

### Notifications and visibility
- **R-4** Whenever a task appears in someone's tasklist, a notification (in-app and email) goes to its candidate group, or to the assignee if there is one.
- **R-6** Admins can see the tasks of their subordinates (users whose manager is the admin, directly or indirectly).
- **R-7** Every user task has an SLA. When it breaches, the current assignee **and** the admin who assigned the task are notified. The SLA clock is not reset on reassignment. A task completed late is accepted and flagged as breached.
- **R-7.1** The triage task has its own SLA. When it breaches, the admin group is notified.

### Operations
- **O-1** Every change of status or assignment is written to an append-only audit log.
- **O-2** Workers are idempotent, so a retried job has no side effects. A technical failure becomes an incident after 3 retries.