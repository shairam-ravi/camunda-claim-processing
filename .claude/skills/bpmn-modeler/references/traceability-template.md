# docs/process-spec.md format

```markdown
# Process specification & traceability

Generated and maintained by the `bpmn-modeler` skill. Source of truth for behaviour: `docs/REQUIREMENTS.md`.

## Processes
| Process id | File | Lanes |
|---|---|---|

## Traceability
| Req | Behaviour (one line) | BPMN elements (ids) | CPT test | Job types | Status |
|---|---|---|---|---|---|
| R-2 | New request lands as a triage task for claims-admins | Event_requestReceived, Task_triageClaims | triageCreatedForAdminGroup | task-notify | done |

## Job types
| Job type | Raised by | Worker class | Idempotency key |
|---|---|---|---|

## Change log
| Date | Req IDs | Change |
|---|---|---|
```

Rules:
- One row for each requirement ID that the processes realise. Requirements that are backend-only (for example R-1.3) say `n/a (backend)` and give the test class.
- Status is `planned`, `red`, or `done`.
- Add a change-log row each time the skill runs in change mode.
