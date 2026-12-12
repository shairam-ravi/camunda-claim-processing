package com.claimprocessing.workers;

import java.util.Map;

/** Human names of the BPMN user tasks, for notification messages (ids from docs/process-spec.md). */
final class TaskLabels {

  private static final Map<String, String> BY_ELEMENT = Map.of(
      "Task_triageClaims", "Triage claims",
      "Task_approveOutcome", "Approve request outcome",
      "Task_verifyClaim", "Verify claim",
      "Task_reviewClaim", "Review claim manually",
      // SLA notify tasks, for when Camunda shows no open user task
      "Task_notifyOverdueOutcome", "Approve request outcome",
      "Task_notifyVerificationSla", "Verify claim",
      "Task_notifyReviewSla", "Review claim manually");

  private TaskLabels() {}

  static String of(String elementId) {
    return BY_ELEMENT.getOrDefault(elementId, elementId);
  }

  /** The claim id when the job is about a claim, else the request reference. */
  static String ref(String requestId, Object claimId, long processInstanceKey) {
    if (claimId != null && !String.valueOf(claimId).isBlank()) {
      return String.valueOf(claimId);
    }
    return requestId != null ? requestId : "process-" + processInstanceKey;
  }

  static String about(String requestId, Object claimId) {
    return claimId != null && !String.valueOf(claimId).isBlank()
        ? "claim " + claimId + " (request " + requestId + ")"
        : "request " + requestId;
  }
}
