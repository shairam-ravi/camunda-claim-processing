package com.claimprocessing.process;

import io.camunda.client.CamundaClient;
import io.camunda.client.api.response.ProcessInstanceEvent;
import io.camunda.process.test.api.CamundaProcessTestContext;
import java.util.Map;

/** Shared helpers for Camunda Process Tests. Job types and ids follow docs/process-spec.md. */
final class ProcessTestSupport {

  static final String REQUEST_PROCESS = "claim-request";
  static final String VERIFICATION_PROCESS = "claim-verification";
  static final String CANCEL_MESSAGE = "RequestCancelled";

  private ProcessTestSupport() {}

  static ProcessInstanceEvent start(CamundaClient client, String processId, Map<String, Object> variables) {
    return client
        .newCreateInstanceCommand()
        .bpmnProcessId(processId)
        .latestVersion()
        .variables(variables)
        .send()
        .join();
  }

  static void publishCancel(CamundaClient client, String requestId) {
    client
        .newPublishMessageCommand()
        .messageName(CANCEL_MESSAGE)
        .correlationKey(requestId)
        .send()
        .join();
  }

  /** Task listeners block task creation until their job completes, so every test needs this. */
  static void completeTaskListenerJobs(CamundaProcessTestContext ctx) {
    ctx.mockJobWorker("task-notify").thenComplete();
  }

  static Map<String, Object> route(String claimId, String mode, String assignee) {
    return Map.of(
        "claimId", claimId,
        "mode", mode,
        "assignee", assignee == null ? "" : assignee,
        "slaDuration", "PT1H",
        "dmnDecisionId", "auto-verify-generic",
        "ruleInputs", Map.of("amount", 50, "currency", "EUR", "daysSinceIncident", 3));
  }
}
