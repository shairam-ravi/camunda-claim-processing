package com.claimprocessing.workers;

import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.notifications.NotificationService;
import com.claimprocessing.workers.ActiveUserTasks.ActiveTask;
import io.camunda.client.annotation.JobWorker;
import io.camunda.client.annotation.Variable;
import io.camunda.client.api.response.ActivatedJob;
import java.util.LinkedHashSet;
import java.util.Optional;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Jobs {@code notify-sla-breach} (R-7) and {@code notify-overdue-triage} (R-7.1), behind the
 * non-interrupting SLA timers.
 *
 * <p>The breached task is looked up in Camunda: its assignee is the <em>current</em> one (it may
 * have been reassigned, and on "Review claim manually" it is the admin, not the {@code assignee}
 * variable), and its key makes the notification idempotent (O-2). If no open task is found, the
 * variables and the job key are used instead.
 */
@Component
public class SlaNotificationWorker {

  private static final Logger log = LoggerFactory.getLogger(SlaNotificationWorker.class);

  private final NotificationService notifications;
  private final ActiveUserTasks activeTasks;
  private final ClaimRepository claims;

  public SlaNotificationWorker(NotificationService notifications, ActiveUserTasks activeTasks,
      ClaimRepository claims) {
    this.notifications = notifications;
    this.activeTasks = activeTasks;
    this.claims = claims;
  }

  @JobWorker(type = "notify-sla-breach", fetchVariables = {"requestId", "claimId", "assignee", "assignedBy"})
  public void slaBreached(ActivatedJob job,
      @Variable(name = "requestId", optional = true) String requestId,
      @Variable(name = "claimId", optional = true) Object claimId,
      @Variable(name = "assignee", optional = true) String assignee,
      @Variable(name = "assignedBy", optional = true) String assignedBy) {
    Optional<ActiveTask> task = openTask(job);
    long taskKey = task.map(ActiveTask::userTaskKey).orElse(job.getKey());
    String label = TaskLabels.of(task.map(ActiveTask::elementId).orElse(job.getElementId()));
    String current = task.map(ActiveTask::assignee).filter(a -> !a.isBlank()).orElse(assignee);

    Long claim = claimId == null || String.valueOf(claimId).isBlank() ? null : Long.parseLong(String.valueOf(claimId));
    // The claim records the admin who made the current assignment, a reassigning admin included;
    // the assignedBy variable only knows the triaging admin.
    String assigner = claim == null ? assignedBy
        : claims.findById(claim).map(Claim::getAssignedBy).filter(a -> !a.isBlank()).orElse(assignedBy);

    Set<String> recipients = new LinkedHashSet<>();
    addIfPresent(recipients, current);
    addIfPresent(recipients, assigner);
    String ref = TaskLabels.ref(requestId, claimId, job.getProcessInstanceKey());
    String message = "SLA breached: " + label + " for " + TaskLabels.about(requestId, claimId);
    recipients.forEach(r -> notifications.notify(r, NotificationService.SLA_BREACH, ref, taskKey, message));

    if (claim != null) {
      claims.markSlaBreached(claim);
    }
  }

  @JobWorker(type = "notify-overdue-triage", fetchVariables = {"requestId"})
  public void triageOverdue(ActivatedJob job, @Variable(name = "requestId", optional = true) String requestId) {
    long taskKey = openTask(job).map(ActiveTask::userTaskKey).orElse(job.getKey());
    String ref = TaskLabels.ref(requestId, null, job.getProcessInstanceKey());
    String message = "Triage overdue for request " + requestId;
    notifications.groupMembers(NotificationService.ADMIN_GROUP)
        .forEach(a -> notifications.notify(a, NotificationService.TRIAGE_OVERDUE, ref, taskKey, message));
  }

  private Optional<ActiveTask> openTask(ActivatedJob job) {
    Optional<ActiveTask> task = activeTasks.find(job.getProcessInstanceKey());
    if (task.isEmpty()) {
      log.warn("No open user task in process instance {}; using variables and job key {}",
          job.getProcessInstanceKey(), job.getKey());
    }
    return task;
  }

  private static void addIfPresent(Set<String> recipients, String user) {
    if (user != null && !user.isBlank()) {
      recipients.add(user);
    }
  }
}
