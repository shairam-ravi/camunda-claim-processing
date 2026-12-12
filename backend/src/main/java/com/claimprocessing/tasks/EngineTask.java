package com.claimprocessing.tasks;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * An open user task as Camunda reports it, plus the {@code requestId} and {@code claimId} process
 * variables that link it to our data (D-4).
 */
public record EngineTask(
    long key,
    String elementId,
    String name,
    String assignee,
    List<String> candidateGroups,
    long processInstanceKey,
    OffsetDateTime createdAt,
    String requestId,
    String claimId) {

  public static final String TRIAGE = "Task_triageClaims";
  public static final String VERIFY = "Task_verifyClaim";
  public static final String REVIEW = "Task_reviewClaim";
  public static final String APPROVE_OUTCOME = "Task_approveOutcome";

  public boolean isAssignedTo(String username) {
    return username.equals(assignee);
  }

  public boolean isUnassigned() {
    return assignee == null || assignee.isBlank();
  }

  public boolean hasCandidateGroup(String group) {
    return candidateGroups != null && candidateGroups.contains(group);
  }
}
