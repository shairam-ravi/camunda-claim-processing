package com.claimprocessing.tasks;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

/** Request and response bodies of the tasks facade. */
public final class TaskForms {

  private TaskForms() {}

  /** R-3: one claim's route, chosen in the triage form. */
  public record RouteInput(Long claimId, String mode, String assignee, String slaDuration) {}

  /**
   * Body of {@code POST /api/tasks/{key}/complete}. Triage sends {@code routes}; verification and
   * review send {@code decision} and {@code reason}; outcome approval sends nothing.
   */
  public record CompleteTask(List<RouteInput> routes, String decision, String reason) {}

  /** Body of {@code POST /api/tasks/{key}/assign}. */
  public record AssignTask(String assignee) {}

  public record RequestView(
      String referenceNo, String channel, String sender, String subject, String status, boolean needsReview,
      String triagedBy, Integer approvedCount, Integer rejectedCount) {}

  public record ClaimView(
      long id, String claimNumber, String claimType, String claimantName, String claimantRef, BigDecimal amount,
      String currency, LocalDate incidentDate, String description, String status, Long duplicateOf,
      String routingMode, String assignee, boolean slaBreached, String decision, String decisionReason,
      String decidedBy, String defaultSla) {}

  /** A task with the request and claims the form needs. */
  public record TaskDetail(EngineTask task, RequestView request, List<ClaimView> claims) {}
}
