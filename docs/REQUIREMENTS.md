# Requirements

## Original requirements
1. Request comes in either by email or a file upload. It can contain one or more claims.
2. Initially it will be landed into admin tasklist.
3. Then, admin can assign to different people, one case per person.
4. When a new task is created, an acknowledge notification goes out to the admin
5. The admin queue should trigger subprocesses for each new tasks created for the person.

## Clarified requirements & decisions
These IDs are stable. `docs/process-spec.md` traces each one to BPMN elements, workers and tests. To change behaviour, edit or add an item here, then run the `bpmn-modeler` skill.

Scope is the **1.5-day MVP** in `docs/PLAN.md`. Items marked **[Deferred]** are kept for production and are not built now. Design rationale is in `docs/DECISIONS.md`.

### Platform
- **D-1** The workflow engine is Camunda 8 Self-Managed **8.10.13**: one Orchestration Cluster container with PostgreSQL secondary storage (`infra/docker-compose.yml`).
- **D-2** The backend uses Java 21 and Spring Boot **4.1.3** (the version the 8.10.13 starter requires). A custom tasklist UI is built with React.
- **D-3** This is an interview demo, so licensing is out of scope.
- **D-4** Claim business data lives in Postgres. Process variables carry only IDs and routing fields, plus the short `decision`, `reason` and `decidedBy` that a verification returns. The only claim facts allowed are `ruleInputs` (amount, currency, days since the incident), which the DMN needs. The backend computes them at triage.

### Intake
- **R-1** A claim request arrives by email or by file upload. One request can contain one or more claims.
  - *Clarification (2026-12-13, decided by the user):* only **admins** upload requests. Handlers can see every request on the Requests page but can't create one: an upload by a handler is a 403. Email intake models an outside mailbox, so it has no acting user (DEC-12).
  - In the MVP, **email is simulated**: a demo-only endpoint feeds the same intake path as upload. Real IMAP intake is **[Deferred]**.
  - In the MVP, files are **CSV only**. XLSX is **[Deferred]**.
- **R-1.1** Claims are generic. Core fields are claim number, type, claimant name and reference, amount, currency, incident date and description. Type-specific fields go into a **free-form** `attributes` map. Validating attributes against a schema per type is **[Deferred]**.
- **R-1.2** A request that can't be parsed, or has zero claims, is still accepted and goes to triage, where the admin can add claims by hand or reject the request.
  - *Clarification (2026-12-12):* adding claims by hand is **[Deferred]**. In the MVP the admin rejects such a request by completing triage with no routes (R-3.2); the original file stays in `request_document`.
- **R-1.3** A duplicate email (same Message-ID) is ignored. A duplicate claim (same claim number and claimant reference) is flagged in triage and not rejected automatically.
- **R-1.4** Saving a request and starting its process happen together. If the process can't be started, nothing is saved and the caller gets an error to retry. An automatic outbox retry is **[Deferred]**.

### Triage (admin)
- **R-2** Every new request lands as one **Triage claims** task in the admin group's tasklist (`claims-admins`).
- **R-3** In triage, the admin routes **each claim** either to **automatic verification** or to **manual verification** by one named user. The person a claim is assigned to is responsible for verifying it.
- **R-3.1** Only active users with the handler or admin role can be assigned.
- **R-3.2** If the admin routes no claims, the request is rejected.
  - *Clarification (2026-12-12):* the claims of a rejected request are marked **cancelled**, each with an audit event, so no claim of a closed request stays open (DEC-13).
- **R-3.3** An admin can cancel a request at any time.
  - **Before any decision is recorded** (during triage or verification): all open verification work ends, and the claims are marked cancelled.
  - **After decisions are recorded** (during outcome approval): every recorded decision is **reverted** (BPMN compensation) and audited, then the request is cancelled.

### Verification (one subprocess per claim)
- **R-5** Each routed claim starts its own verification subprocess. It is a service or business-rule step (automatic) or a user task (manual), according to the admin's routing. The subprocess only **determines** the decision. The parent request process **records** it (see R-3.3).
- **R-5.1** Automatic verification uses rules per claim type (DMN). An unknown type uses the GENERIC rules. If the result is inconclusive, the claim goes to manual review by the admin who triaged it. A technical rules failure becomes an incident in Operate.
- **R-5.2** A manual verification ends in APPROVED or REJECTED, with a reason.
- **R-5.3** When every claim has a decision, the decisions are recorded, and the **triaging admin approves the request outcome**. Then the request is completed with approved and rejected counts.

### Notifications and visibility
- **R-4** Whenever a task appears in someone's tasklist, a notification goes to its candidate group, or to the assignee if there is one.
  - In the MVP, notifications are in-app (the UI **polls every 5 seconds**), plus an email that is **written to the log**.
  - SSE push and real SMTP are **[Deferred]**.
- **R-6** Admins can see **all tasks** ("All tasks" view). Handlers see their own tasks ("My tasks"). A manager/subordinate hierarchy is **[Deferred]**.
- **R-7** Every user task has an SLA. When it breaches, the current assignee **and** the admin who assigned the task are notified. The SLA clock is not reset on reassignment. A task completed late is accepted and flagged as breached.
- **R-7.1** The triage task has its own SLA. When it breaches, the admin group is notified.

### Users
- **U-1** In the MVP, the user is chosen with an "acting as" switcher. The backend reads the role from the `X-User` header. Real login (Spring Security / SSO) is **[Deferred]**.

### Operations
- **O-1** Every change of status or assignment, and every decision recorded or reverted, is written to an append-only audit log.
  - *Clarification (2026-12-12):* this covers **request** status changes as well as claim changes. Claim events go to `claim_event`; request status changes go to `request_event` (from, to, actor, job key), starting with the request's receipt (DEC-14).
  - *Clarification (2026-12-13, decided by the user):* assignments and reassignments between those steps are **not** audited for now. The audit log covers status changes of requests and claims, and decisions recorded or reverted, which is enough until a need arises. Ways to add assignment audit are in DEC-16.
- **O-2** Workers are idempotent, so a retried job has no side effects. A technical failure becomes an incident after 3 retries.
