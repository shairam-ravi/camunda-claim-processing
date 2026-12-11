# Worker recipe (test → worker → idempotency)

Use this for each new job type, whether it comes from a service task, a compensation handler or a task listener.

1. **Unit test first** in `backend/src/test/java/.../workers/<Name>WorkerTest.java`:
   - Happy path: the expected database change, plus a `claim_event` or `notification` row.
   - **Idempotent repeat:** the same job key twice gives one side effect. The second call is a no-op and still completes.
   - Technical failure: throw, so the starter fails the job with retries decremented. Don't swallow the exception.
   - Business outcome that the BPMN must route on: throw a BPMN error (`CamundaError.bpmnError(code, msg)`) only if the model has a matching error boundary. Otherwise set an output variable.
2. Run the test and **confirm it fails** (red).
3. Implement `<Name>Worker` with `@JobWorker(type = "<job-type>")`:
   - Read only the variables the worker needs (`fetchVariables`).
   - Make it idempotent by inserting the `claim_event` / `notification` row first. The unique key is `(claim_id, type, job_key)` or `(recipient, type, task_key)`. A unique-key violation means "already done", so return.
   - Do the side effect in the same transaction as the marker row.
   - Return only routing or decision variables, never claim content (D-4).
4. Green, then refactor. Add the job type to the trace row in `docs/process-spec.md`.
5. In the CPT test, the worker is either the real bean (with Testcontainers Postgres) or a mock created with `processTestContext.mockJobWorker("<job-type>")`. Mock it for path tests. The real worker is covered by its own test.
