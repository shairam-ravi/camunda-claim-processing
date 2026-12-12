# BPMN conventions (Camunda 8.10)

## Structure
- One file per process, **one executable pool** (`bpmn:collaboration` + `bpmn:participant processRef=…`).
- The pool is divided into **lanes by role**. Every top-level flow node belongs to exactly one lane (`flowNodeRef`). Elements inside an embedded or event subprocess belong to the lane of the subprocess.
  - `claim-request`: `Lane_intake` "Intake system", `Lane_admin` "Claims admin", `Lane_coordinator` "Request coordinator".
  - `claim-verification`: `Lane_engine` "Verification engine", `Lane_handler` "Claims handler", `Lane_admin` "Claims admin".
- Explicit gateways for every split and merge. No conditional flows straight out of tasks, and no implicit merges.
- Every exclusive gateway that splits has a **default flow** pointing at the safe path.
- Use a parallel multi-instance (`isSequential="false"`) for "per claim" work.
- Child processes are called by `zeebe:calledElement processId="…" propagateAllChildVariables="false"`, with explicit input and output mappings.

## Naming
| Element | Pattern | Example |
|---|---|---|
| Task | Verb + object | "Triage claims" |
| Event | Object + past participle | "Request received", "Verification SLA breached" |
| Gateway (split) | Question | "Verification mode?" |
| Gateway (merge) | none, or "Merge" | |
| IDs | `<Type>_<camelCase>`: `Event_`, `Task_`, `Gateway_`, `Flow_`, `Lane_`, `Participant_`, `SubProcess_` | `Task_triageClaims` |
| Job types | kebab-case, verb-noun | `record-decision` |

## Zeebe extensions
- **User tasks** are Camunda user tasks: `<zeebe:userTask/>`.
  - `zeebe:assignmentDefinition` uses `candidateGroups="claims-admins"` or `assignee="=assignee"`.
  - Task listeners (required, the lint checks them):
    ```xml
    <zeebe:taskListeners>
      <zeebe:taskListener eventType="creating" type="task-notify" retries="3"/>
      <zeebe:taskListener eventType="assigning" type="task-notify" retries="3"/>
    </zeebe:taskListeners>
    ```
  - **SLA** (required): a non-interrupting timer boundary event with `timeDuration` taken from a variable (`=slaDuration`, `=triageSla`). It leads to a notify service task, then an end event named "… notified".
- **Service tasks:** `zeebe:taskDefinition type="…" retries="3"`.
- **Business rule tasks:** `zeebe:calledDecision decisionId="=dmnDecisionId" resultVariable="autoResult"`. Every DMN ends with a catch-all rule that returns `INCONCLUSIVE` (DEC-4).
- **Messages:** `zeebe:subscription correlationKey="=requestId"`.
- **Compensation:** `bpmn:boundaryEvent` with `compensateEventDefinition`, attached by `association` to a handler with `isForCompensation="true"`. For a multi-instance activity, the handler is multi-instance over the same collection. It is thrown from an event subprocess with an intermediate throw `compensateEventDefinition`, with no `activityRef`, which broadcasts it.

## Variables (D-4)
Only IDs, routing fields and short decision fields are allowed: `requestId`, `claimRoutes[{claimId, mode, assignee, slaDuration, dmnDecisionId, ruleInputs}]`, `triagedBy`, `assignedBy`, `triageSla`, `outcomeSla`, `decision`, `reason`, `decidedBy`, `verificationResults[{claimId, decision, reason, decidedBy}]`.
- `ruleInputs` = `{amount, currency, daysSinceIncident}`: the minimum facts the DMN needs. The backend computes them at triage. Free text, claimant data and attributes stay in Postgres.
- Multi-instance call activities declare `decision`/`reason`/`decidedBy` as local inputs (`=null`), so parallel children don't overwrite each other's outputs.

## Fixed names (tests depend on them)
- Message `RequestCancelled`, correlation `=requestId`.
- Job types: `task-notify`, `notify-overdue-triage`, `notify-sla-breach`, `record-decision`, `revert-decision`, `finalize-request`, `mark-request-rejected`, `mark-request-cancelled`.
- DMN ids: `auto-verify-generic`, `auto-verify-insurance`, `auto-verify-expense`. Each outputs `{decision, reason}` with hit policy FIRST.

## DI placeholder grid (create mode only)
These values exist only so Desktop Modeler can open the file. The user re-lays it out once.
- Participant at x=160, y=80. Lane label strip 30 px, so lanes start at x=190. Each lane is **250 px** high, stacked in lane order. A lane holding an event subprocess grows to 450 px. The participant's width covers the last column plus 110.
- Column *c* has x = 250 + c×150. A node's column is its order along the main path. Branch nodes take the column after the node they come from.
- Main row centre y = laneTop + 80. A branch or SLA path goes in the sub-row, centre y = laneTop + 190, so a task in the main row (±40) and one in the sub-row don't overlap.
- Sizes: tasks 100×80, events 36×36, gateways 50×50. Bounds are centred on (x+50, rowY).
- Boundary events sit on the host's bottom edge: x = host.x + 64, y = host.y + 62.
- An event subprocess is an expanded shape (`isExpanded="true"`) in its lane, below the main row, 400×150.
- Edges: two waypoints, from the source's right-centre to the target's left-centre. If the y values differ, add a bend at the source's x + 25. From a boundary event, the first waypoint is the event's bottom-centre.
- Text annotations aren't used.
