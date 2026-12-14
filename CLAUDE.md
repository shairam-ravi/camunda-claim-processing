# CLAUDE.md

**Before any work, read `docs/REQUIREMENTS.md` and `docs/PLAN.md`.** Design rationale: `docs/DECISIONS.md`. Test plan: `docs/TESTING.md`.

## Stack and versions
- Camunda 8 Self-Managed **8.10.13**: the Orchestration Cluster with PostgreSQL secondary storage (`infra/docker-compose.yml`).
- Java 21, Spring Boot **4.1.3** (pinned by `camunda-spring-boot-starter` 8.10.13), Maven wrapper.
- PostgreSQL 16 with Flyway; React + Vite + TypeScript frontend.
- Tests: JUnit 5, Camunda Process Test 8.10.13 (Testcontainers, needs Docker), Vitest, Playwright (one smoke test).

## Build, test, lint
- Backend: `cd backend && ./mvnw test`. Docker must be running.
- BPMN lint: `node .claude/skills/bpmn-modeler/scripts/lint.mjs`. Run `npm install` in that folder on first use. It must report 0 errors.
- Frontend: `cd frontend && npm test`. E2E: `npx playwright test`.
- Runtime: `docker compose -f infra/docker-compose.yml up -d`.

## Conventions
- **Test-first:** write a failing test, see it fail for the right reason, make it pass, then commit. Put the requirement ID in `@DisplayName`.
- **BPMN/DMN changes go through the `bpmn-modeler` skill.** Never rename an existing element id. In change mode, edit the diagram data (DI) along with the semantics.
- **Workers are idempotent.** Insert the `claim_event` / `notification` marker row first (unique key), then do the side effect. A repeat is a no-op. Technical failures throw, and become incidents after 3 retries.
- **Process variables hold IDs and routing fields only** (D-4). That means `requestId`, `claimId`, routes, short `decision`/`reason`/`decidedBy`, and `ruleInputs`. Claim content stays in Postgres.
- **Never read, print or commit `.env` files** or any other secrets. This is enforced: `.claude/hooks/block-secrets.mjs` (a `PreToolUse` hook in `.claude/settings.json`) blocks file tools and shell commands that touch credential, key or secret files, `git commit --no-verify`, and commits with such a file staged; `permissions.deny` rules back it up. `.env.example` and `.env.template` stay allowed for the hook, but the `**/.env.*` deny rule also blocks reading and editing them.
- **Branches:** start each change on a new branch from an up-to-date `master` (`feat/…`, `fix/…`, `chore/…`, `docs/…`), one commit per green slice. Merge through a pull request into `master` once CI is green (it is required); never commit to `master` directly. Delete the branch once it is merged.
- Don't build anything outside the approved plan. If scope changes, update the plan and stop for approval.
