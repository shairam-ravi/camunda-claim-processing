---
name: bpmn-modeler
description: Create or change this project's Camunda 8 BPMN/DMN from docs/REQUIREMENTS.md, test-first. Use when requirements change, when adding or altering process behaviour (tasks, gateways, timers, SLAs, notifications, compensation), or when asked to model, regenerate or fix the claim-request / claim-verification processes. Keeps docs/process-spec.md traceability, CPT tests, workers and diagram data (DI) in step.
---

# bpmn-modeler

The process models live in `backend/src/main/resources/camunda/`. Each requirement ID in `docs/REQUIREMENTS.md` traces to BPMN elements, a CPT test and, if needed, a worker. The trace table is `docs/process-spec.md`.

**Always test-first.** A behaviour change starts with a failing Camunda Process Test (CPT). Only then is the XML edited.

Read before editing:
- `references/conventions.md`: modelling rules, IDs, lanes, Zeebe extensions and the DI grid. **Mandatory.**
- `references/worker-recipe.md`: needed when a service task or listener job type is added or changed.
- `references/traceability-template.md`: the format of `docs/process-spec.md`.

## Pick the mode
- **Create mode:** no `.bpmn` file exists for the process, or the user explicitly asks to regenerate. This overwrites any manual layout, so confirm with the user before regenerating a file they have laid out.
- **Change mode:** everything else. Edit the existing XML in place and keep the user's layout.

## Workflow (both modes)
1. **Read** `docs/REQUIREMENTS.md`, `docs/process-spec.md` and `docs/DECISIONS.md`. List the requirement IDs that are new, changed or removed compared with the trace table. If a requirement is ambiguous, ask; don't guess.
2. **Update the trace table** in `docs/process-spec.md`. For each affected ID, list the elements (by ID), CPT test, worker job type and status (`planned`).
3. **Write or adjust the CPT tests** in `backend/src/test/java/.../process/`. Name each test by behaviour, and put the requirement ID in `@DisplayName`. Run them and **confirm they fail for the expected reason**, for example "element not found" or the wrong path, not a compile error elsewhere.
4. **Edit the BPMN/DMN XML.**
   - The semantics follow `conventions.md`.
   - **Create mode:** write the placeholder DI grid (conventions §DI). The user then lays out the lanes in Desktop Modeler.
   - **Change mode:** edit DI together with the semantics:
     - A new shape goes next to its predecessor, in the lane it belongs to. Use the same y-centre as the row; x is the neighbour's x plus 150. Shift later shapes in that row right by 150 if they would overlap.
     - New or re-pointed flows get waypoints recomputed: right-angle segments, starting at the source's right or bottom edge and ending at the target's left or top edge.
     - Deleting an element also deletes its `BPMNShape` or `BPMNEdge`, and any flows connected to it.
     - A lane that gains a shape grows downwards, if needed, together with the participant's bounds.
5. **Lint:** `node .claude/skills/bpmn-modeler/scripts/lint.mjs`. On first use, run `npm install` in `scripts/`. There must be zero errors. Warnings about overlap are acceptable only in create mode.
6. **Workers:** for each new or changed job type, follow `worker-recipe.md` (unit test first, idempotent). Delete the workers and tests of removed job types.
7. **Run** `./mvnw test` in `backend/` until it passes. Set the trace rows to `done`.
8. **Report** to the user: the requirements touched, the elements added, changed or removed, the tests, and any DI the user should tidy in Desktop Modeler.

## Don'ts
- Don't change the IDs of existing elements. Tests, workers and running instances depend on them. Rename the `name`, not the `id`.
- Don't put claim content in process variables. Only IDs, routing fields and short decision fields are allowed (D-4).
- Don't add a camunda form to a user task. The React UI renders tasks (D-2).
- Don't let compensation depend on activities inside a called process, or inside a multi-instance step that is still running. 8.10 won't invoke those handlers (DEC-3).
