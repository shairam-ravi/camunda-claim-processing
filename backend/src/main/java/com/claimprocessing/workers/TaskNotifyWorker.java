package com.claimprocessing.workers;

import com.claimprocessing.notifications.NotificationService;
import io.camunda.client.annotation.JobWorker;
import io.camunda.client.annotation.Variable;
import io.camunda.client.api.response.ActivatedJob;
import io.camunda.client.api.search.enums.ListenerEventType;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * Job {@code task-notify}: the {@code creating} and {@code assigning} task listeners on every user
 * task (R-4).
 *
 * <ul>
 *   <li>{@code creating}: every member of the task's candidate groups gets TASK_CREATED. An
 *       assignee set at creation is left to the {@code assigning} event, which Camunda also fires,
 *       so they are told once.
 *   <li>{@code assigning}: the new assignee gets TASK_ASSIGNED. Unassigning notifies nobody.
 * </ul>
 *
 * Keyed by the user task key, so a retried listener job is a no-op (O-2).
 */
@Component
public class TaskNotifyWorker {

  private final NotificationService notifications;

  public TaskNotifyWorker(NotificationService notifications) {
    this.notifications = notifications;
  }

  @JobWorker(type = "task-notify", fetchVariables = {"requestId", "claimId"})
  public void handle(ActivatedJob job,
      @Variable(name = "requestId", optional = true) String requestId,
      @Variable(name = "claimId", optional = true) Object claimId) {
    var task = job.getUserTask();
    long taskKey = task.getUserTaskKey();
    String label = TaskLabels.of(job.getElementId());
    String ref = TaskLabels.ref(requestId, claimId, job.getProcessInstanceKey());
    String about = TaskLabels.about(requestId, claimId);

    if (job.getListenerEventType() == ListenerEventType.CREATING) {
      Set<String> members = new LinkedHashSet<>();
      List<String> groups = task.getCandidateGroups() == null ? List.of() : task.getCandidateGroups();
      groups.forEach(g -> members.addAll(notifications.groupMembers(g)));
      String message = "New task for your group: " + label + " for " + about;
      members.forEach(m -> notifications.notify(m, NotificationService.TASK_CREATED, ref, taskKey, message));
    } else if (job.getListenerEventType() == ListenerEventType.ASSIGNING) {
      String assignee = task.getAssignee();
      if (assignee != null && !assignee.isBlank()) {
        notifications.notify(assignee, NotificationService.TASK_ASSIGNED, ref, taskKey,
            "Assigned to you: " + label + " for " + about);
      }
    }
  }
}
