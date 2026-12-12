package com.claimprocessing.workers;

import static com.claimprocessing.notifications.NotificationService.ADMIN_GROUP;
import static com.claimprocessing.notifications.NotificationService.SLA_BREACH;
import static com.claimprocessing.notifications.NotificationService.TASK_ASSIGNED;
import static com.claimprocessing.notifications.NotificationService.TASK_CREATED;
import static com.claimprocessing.notifications.NotificationService.TRIAGE_OVERDUE;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.notifications.NotificationService;
import com.claimprocessing.workers.ActiveUserTasks.ActiveTask;
import io.camunda.client.api.response.ActivatedJob;
import io.camunda.client.api.response.UserTaskProperties;
import io.camunda.client.api.search.enums.ListenerEventType;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** task-notify, notify-sla-breach, notify-overdue-triage: who is notified, about which task (R-4, R-7, R-7.1). */
class NotificationWorkersTest {

  static final long JOB_KEY = 5000L;
  static final long PROCESS_INSTANCE = 6000L;

  NotificationService notifications = mock(NotificationService.class);
  ActiveUserTasks activeTasks = mock(ActiveUserTasks.class);
  ClaimRepository claims = mock(ClaimRepository.class);
  TaskNotifyWorker taskNotify = new TaskNotifyWorker(notifications);
  SlaNotificationWorker sla = new SlaNotificationWorker(notifications, activeTasks, claims);

  @BeforeEach
  void admins() {
    when(notifications.groupMembers(ADMIN_GROUP)).thenReturn(List.of("admin1", "admin2"));
  }

  private static ActivatedJob listenerJob(ListenerEventType event, String elementId, Long userTaskKey,
      String assignee, List<String> groups) {
    var props = mock(UserTaskProperties.class);
    when(props.getUserTaskKey()).thenReturn(userTaskKey);
    when(props.getAssignee()).thenReturn(assignee);
    when(props.getCandidateGroups()).thenReturn(groups);
    var job = mock(ActivatedJob.class);
    when(job.getKey()).thenReturn(JOB_KEY);
    when(job.getProcessInstanceKey()).thenReturn(PROCESS_INSTANCE);
    when(job.getElementId()).thenReturn(elementId);
    when(job.getListenerEventType()).thenReturn(event);
    when(job.getUserTask()).thenReturn(props);
    return job;
  }

  private static ActivatedJob serviceJob(String elementId) {
    var job = mock(ActivatedJob.class);
    when(job.getKey()).thenReturn(JOB_KEY);
    when(job.getProcessInstanceKey()).thenReturn(PROCESS_INSTANCE);
    when(job.getElementId()).thenReturn(elementId);
    return job;
  }

  @Test
  @DisplayName("R-4: a new group task notifies every member of its candidate group")
  void creatingNotifiesCandidateGroup() {
    var job = listenerJob(ListenerEventType.CREATING, "Task_triageClaims", 77L, null, List.of(ADMIN_GROUP));

    taskNotify.handle(job, "REQ-1", null);

    verify(notifications).notify(eq("admin1"), eq(TASK_CREATED), eq("REQ-1"), eq(77L), contains("Triage claims"));
    verify(notifications).notify(eq("admin2"), eq(TASK_CREATED), eq("REQ-1"), eq(77L), contains("Triage claims"));
  }

  @Test
  @DisplayName("R-4: assigning a task notifies the assignee, referring to the claim")
  void assigningNotifiesAssignee() {
    var job = listenerJob(ListenerEventType.ASSIGNING, "Task_verifyClaim", 78L, "handler1", List.of());

    taskNotify.handle(job, "REQ-1", 42);

    verify(notifications).notify(eq("handler1"), eq(TASK_ASSIGNED), eq("42"), eq(78L), contains("Verify claim"));
  }

  @Test
  @DisplayName("R-4: creating a task with only an assignee leaves the notice to the assigning event")
  void creatingWithoutGroupNotifiesNobody() {
    var job = listenerJob(ListenerEventType.CREATING, "Task_approveOutcome", 79L, "admin1", List.of());

    taskNotify.handle(job, "REQ-1", null);

    verify(notifications, never()).notify(anyString(), anyString(), anyString(), anyLong(), anyString());
  }

  @Test
  @DisplayName("R-4: unassigning (no assignee) notifies nobody")
  void unassignNotifiesNobody() {
    var job = listenerJob(ListenerEventType.ASSIGNING, "Task_verifyClaim", 78L, null, List.of());

    taskNotify.handle(job, "REQ-1", 42);

    verify(notifications, never()).notify(anyString(), anyString(), anyString(), anyLong(), anyString());
  }

  @Test
  @DisplayName("R-7: SLA breach notifies the current assignee from Camunda and the assigning admin, and flags the claim")
  void slaBreachNotifiesCurrentAssigneeAndAdmin() {
    when(activeTasks.find(PROCESS_INSTANCE)).thenReturn(Optional.of(new ActiveTask(81L, "Task_verifyClaim", "handler2")));

    sla.slaBreached(serviceJob("Task_notifyVerificationSla"), "REQ-1", "42", "handler1", "admin1");

    verify(notifications).notify(eq("handler2"), eq(SLA_BREACH), eq("42"), eq(81L), contains("Verify claim"));
    verify(notifications).notify(eq("admin1"), eq(SLA_BREACH), eq("42"), eq(81L), contains("Verify claim"));
    verify(notifications, never()).notify(eq("handler1"), anyString(), anyString(), anyLong(), anyString());
    verify(claims).markSlaBreached(42L);
  }

  @Test
  @DisplayName("R-7: after a reassignment, the admin who reassigned is told, not the one who triaged")
  void slaBreachNotifiesReassigningAdmin() {
    when(activeTasks.find(PROCESS_INSTANCE)).thenReturn(Optional.of(new ActiveTask(81L, "Task_verifyClaim", "handler2")));
    var claim = new com.claimprocessing.claims.Claim(1L, "CN-1", "GENERIC", "Ann", null, java.math.BigDecimal.ONE,
        "EUR", null, null, java.util.Map.of());
    claim.route("MANUAL", "handler1", "admin1");
    claim.reassign("handler2", "admin2");
    when(claims.findById(42L)).thenReturn(Optional.of(claim));

    sla.slaBreached(serviceJob("Task_notifyVerificationSla"), "REQ-1", "42", "handler1", "admin1");

    verify(notifications).notify(eq("handler2"), eq(SLA_BREACH), eq("42"), eq(81L), anyString());
    verify(notifications).notify(eq("admin2"), eq(SLA_BREACH), eq("42"), eq(81L), anyString());
    verify(notifications, never()).notify(eq("admin1"), anyString(), anyString(), anyLong(), anyString());
  }

  @Test
  @DisplayName("R-7: when the admin is also the assignee, they are notified once")
  void slaBreachNotifiesAdminAssigneeOnce() {
    when(activeTasks.find(PROCESS_INSTANCE)).thenReturn(Optional.of(new ActiveTask(82L, "Task_reviewClaim", "admin1")));

    sla.slaBreached(serviceJob("Task_notifyReviewSla"), "REQ-1", "42", "handler1", "admin1");

    verify(notifications).notify(eq("admin1"), eq(SLA_BREACH), eq("42"), eq(82L), contains("Review claim manually"));
    verify(notifications, never()).notify(eq("handler1"), anyString(), anyString(), anyLong(), anyString());
  }

  @Test
  @DisplayName("R-7: if Camunda shows no open task, fall back to the variables, keyed by the job")
  void slaBreachFallsBackToVariables() {
    when(activeTasks.find(PROCESS_INSTANCE)).thenReturn(Optional.empty());

    sla.slaBreached(serviceJob("Task_notifyVerificationSla"), "REQ-1", "42", "handler1", "admin1");

    verify(notifications).notify(eq("handler1"), eq(SLA_BREACH), eq("42"), eq(JOB_KEY), anyString());
    verify(notifications).notify(eq("admin1"), eq(SLA_BREACH), eq("42"), eq(JOB_KEY), anyString());
  }

  @Test
  @DisplayName("R-7: the outcome-approval SLA has no claim: refer to the request, flag nothing")
  void outcomeSlaBreachRefersToRequest() {
    when(activeTasks.find(PROCESS_INSTANCE)).thenReturn(Optional.of(new ActiveTask(83L, "Task_approveOutcome", "admin1")));

    sla.slaBreached(serviceJob("Task_notifyOverdueOutcome"), "REQ-1", null, "admin1", "admin1");

    verify(notifications).notify(eq("admin1"), eq(SLA_BREACH), eq("REQ-1"), eq(83L), contains("Approve request outcome"));
    verifyNoInteractions(claims);
  }

  @Test
  @DisplayName("R-7.1: overdue triage notifies every admin")
  void overdueTriageNotifiesAdmins() {
    when(activeTasks.find(PROCESS_INSTANCE)).thenReturn(Optional.of(new ActiveTask(84L, "Task_triageClaims", null)));

    sla.triageOverdue(serviceJob("Task_notifyOverdueTriage"), "REQ-1");

    verify(notifications).notify(eq("admin1"), eq(TRIAGE_OVERDUE), eq("REQ-1"), eq(84L), contains("REQ-1"));
    verify(notifications).notify(eq("admin2"), eq(TRIAGE_OVERDUE), eq("REQ-1"), eq(84L), contains("REQ-1"));
  }

  @Test
  @DisplayName("O-2: a Camunda search failure propagates, so the job is retried")
  void searchFailurePropagates() {
    when(activeTasks.find(PROCESS_INSTANCE)).thenThrow(new IllegalStateException("camunda down"));

    assertThatThrownBy(() -> sla.slaBreached(serviceJob("Task_notifyVerificationSla"), "REQ-1", "42", "h", "a"))
        .isInstanceOf(IllegalStateException.class);
  }
}
