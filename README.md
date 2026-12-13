# Claim processing (Camunda 8 MVP)

[![CI](https://github.com/shairam-ravi/camunda-claim-processing/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/shairam-ravi/camunda-claim-processing/actions/workflows/ci.yml)

Claim requests arrive by upload or (simulated) email, an admin triages each claim to the rules
(DMN) or to a handler, handlers verify, and the admin approves the outcome. Cancelling a request
after its decisions are recorded reverts them (compensation).

- Requirements: `docs/REQUIREMENTS.md` · Plan: `docs/PLAN.md` · Decisions: `docs/DECISIONS.md` · Tests: `docs/TESTING.md`
- Stack: Camunda 8.10.13 Self-Managed (PostgreSQL secondary storage), Spring Boot 4.1.3 / Java 21, PostgreSQL 16, React + Vite + TypeScript.

## Set up after cloning

**Install first:** Docker Desktop (or Docker Engine with Compose v2), JDK 21, and Node **20.19+ or
22.12+** (Vite 8's minimum). Docker needs about 3 GB of memory, and ports 5432, 8080, 8081, 5173,
26500 and 9600 must be free.

Then, from the repo root (same command on Windows, macOS and Linux):

```bash
git clone https://github.com/shairam-ravi/camunda-claim-processing.git
cd camunda-claim-processing
node scripts/setup.mjs          # add --e2e for the Playwright browser, --no-start to skip Docker
```

The script is safe to run again; each step skips what is already done. It:
1. **Checks the tools:** Node, Java 21, and Docker running. It stops with a clear message if one is missing.
2. **Checks the ports** and warns about any that are taken.
3. **Creates `infra/.env`** with random local passwords if it doesn't exist. There is nothing to
   replace: the file is ready to use. It is git-ignored and the passwords are never printed; the
   Camunda login password is `CAMUNDA_DEMO_PASSWORD` in it. If `infra/.env` already exists, it
   checks that every key has a value and warns about any still set to the example placeholder.
4. **Installs dependencies:** `npm ci` in `frontend/` and in the BPMN lint folder, and compiles the
   backend (downloading its Maven dependencies).
5. **Starts Postgres and Camunda** with Docker Compose and waits until Camunda is healthy.

**Setting it up by hand** instead: copy `infra/.env.example` to `infra/.env` and replace every
value. Use letters, digits and dashes only: Docker Compose and Spring read the file with different
quoting rules. Then run `docker compose -f infra/docker-compose.yml up -d` and wait until
`docker compose -f infra/docker-compose.yml ps` shows `orchestration` as healthy.

**Passwords are fixed when Postgres first starts.** Changing them in `infra/.env` later has no
effect until you reset the stack with `docker compose -f infra/docker-compose.yml down -v`, which
deletes all demo data.

## Run it

Start Camunda first (the setup script does), then run the backend and frontend in **two terminals**
from the repo root. The backend deploys the BPMN when it starts, so it fails if Camunda isn't healthy yet.

```bash
cd backend  && ./mvnw spring-boot:run "-Dspring-boot.run.profiles=demo"   # API on :8081 (Windows: .\mvnw.cmd)
cd frontend && npm run dev                                               # UI on http://localhost:5173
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
node .claude/skills/bpmn-modeler/scripts/lint.mjs   # BPMN lint, 0 errors
cd frontend && npm test                    # Vitest
cd frontend && npx playwright test         # one end-to-end smoke test; needs the Compose stack up
node --test scripts/setup.test.mjs         # the setup script's own tests
```

The smoke test starts the backend and the dev server itself, or reuses ones already running.
It needs the Chromium browser: `node scripts/setup.mjs --e2e`, or `npx playwright install chromium` in `frontend/`.
