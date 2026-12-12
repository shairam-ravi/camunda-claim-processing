# Claim processing (Camunda 8 MVP)

Claim requests arrive by upload or (simulated) email, an admin triages each claim to the rules
(DMN) or to a handler, handlers verify, and the admin approves the outcome. Cancelling a request
after its decisions are recorded reverts them (compensation).

- Requirements: `docs/REQUIREMENTS.md` · Plan: `docs/PLAN.md` · Decisions: `docs/DECISIONS.md` · Tests: `docs/TESTING.md`
- Stack: Camunda 8.10.13 Self-Managed (PostgreSQL secondary storage), Spring Boot 4.1.3 / Java 21, PostgreSQL 16, React + Vite + TypeScript.

## Run it

Needs Docker, Java 21 and Node 20+.

**Credentials first.** No passwords are committed. Copy the example file and replace every value
with your own throwaway local passwords:

```bash
cp infra/.env.example infra/.env      # git-ignored; never commit it
```

Docker Compose and the backend both read `infra/.env`. The example values are placeholders: don't
use them, and don't reuse passwords you use anywhere else.

```bash
docker compose -f infra/docker-compose.yml up -d          # Postgres + Camunda (Operate/Tasklist on :8080)
cd backend  && ./mvnw spring-boot:run -Dspring-boot.run.profiles=demo   # API on :8081
cd frontend && npm install && npm run dev                  # UI on http://localhost:5173
```

The `demo` profile enables the simulated-email endpoint. There is no login: pick a user in
**Acting as** (top right). Admins: `admin1`, `admin2`. Handlers: `handler1`, `handler2`, `handler3`.

Camunda Operate (http://localhost:8080/operate) shows the process instances, incidents and the
compensation path. Log in as `demo` with your `CAMUNDA_DEMO_PASSWORD`. Camunda Tasklist shows the same tasks, but complete them in this app, not there:
Tasklist bypasses the backend, so routes and decisions would not be saved.

## Demo script (about 10 minutes)

1. **Upload (R-1).** As `admin1`, open **Requests**, choose `samples/three-claims.csv`, click
   **Upload**. A request `REQ-…` with 3 claims appears in status TRIAGE. Admins get a notification (bell).
2. **Triage (R-3).** Open **My tasks** → **Triage claims** → **Claim task**. Route:
   - `CN-1001` (insurance, 800 EUR): **Auto**. The rules approve insurance claims up to 1000.
   - `CN-1002`: **Manual** → Casey Handler, SLA **1 minute** (to show a breach).
   - `CN-1003`: **Manual** → Drew Handler.

   **Complete triage.** The request moves to IN_VERIFICATION.
3. **SLA breach (R-7).** Wait a minute without acting on `CN-1002`. Casey and `admin1` get an
   "SLA breached" notification, and the backend log shows the email:
   `EMAIL to=… subject="…"`.
4. **Verify (R-5.2).** Act as `handler1` → **My tasks** → **Verify claim** → reason → **Approve claim**.
   Act as `handler2` and do the same for `CN-1003` (approve or reject).
5. **Approve outcome (R-5.3).** Act as `admin1` → **Approve request outcome**. The table shows each
   claim's decision and who made it. **Approve outcome** → the request is COMPLETED with its counts.
6. **Cancel with compensation (R-3.3).** Upload the file again and repeat steps 2 and 4 until
   **Approve request outcome** is open. On **Requests**, click **Cancel**. The request becomes
   CANCELLED and every recorded decision is reverted. In Operate, the instance shows the
   compensation path. The audit log has the rows:
   ```bash
   docker exec claims-postgres psql -U claims -d claims -c "select * from claim_event order by id desc limit 10"
   docker exec claims-postgres psql -U claims -d claims -c "select * from request_event order by id desc limit 10"
   ```
7. **Simulated email and duplicates (DEC-9, R-1.3).** On **Requests**, click **Simulate incoming
   email**: a new request arrives from `claims@partner.example.com`, its claims flagged as possible
   duplicates of the uploaded ones. **Resend last email** repeats the Message-ID and is ignored.
8. **Unreadable file (R-1.2).** Upload `samples/unparseable.csv`. It still reaches triage, flagged
   "needs review"; completing triage with no claims routed rejects the request.

## Tests

```bash
cd backend  && ./mvnw test                 # unit, slice, Postgres and Camunda process tests (needs Docker)
node .claude/skills/bpmn-modeler/scripts/lint.mjs   # BPMN lint, 0 errors (npm install in that folder first)
cd frontend && npm test                    # Vitest
cd frontend && npx playwright test         # one end-to-end smoke test; needs the Compose stack up
```

The smoke test starts the backend and the dev server itself, or reuses ones already running.
First time: `npx playwright install chromium`.
