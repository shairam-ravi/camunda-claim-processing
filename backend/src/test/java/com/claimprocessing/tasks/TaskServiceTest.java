package com.claimprocessing.tasks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.claimprocessing.TestcontainersConfiguration;
import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.CurrentUser.Role;
import com.claimprocessing.actas.ForbiddenException;
import com.claimprocessing.claims.Channel;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.tasks.TaskForms.CompleteTask;
import com.claimprocessing.tasks.TaskForms.RouteInput;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** The tasks facade: who sees, claims, reassigns and completes what; cancelling a request (R-2, R-3, R-3.3, R-5.2, R-5.3, R-6). */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Import({TestcontainersConfiguration.class, TaskService.class, AppUsers.class})
class TaskServiceTest {

  static final String REF = "REQ-20261212-TSK001";
  static final CurrentUser ADMIN = new CurrentUser("admin1", "Avery Admin", Role.ADMIN);
  static final CurrentUser ADMIN2 = new CurrentUser("admin2", "Blake Admin", Role.ADMIN);
  static final CurrentUser HANDLER = new CurrentUser("handler1", "Casey Handler", Role.HANDLER);

  @Autowired TaskService tasks;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;
  @MockitoBean TaskEngine engine;
  @MockitoBean TriageService triage;

  JdbcTemplate jdbc;
  long requestId;
  long claimId;
  EngineTask triageTask;
  EngineTask verifyTask;
  EngineTask otherHandlersTask;
  EngineTask outcomeTask;

  @BeforeEach
  void seed() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    jdbc.update("update app_user set active = true");
    requestId = requests.save(new ClaimRequest(REF, Channel.UPLOAD, "admin1", null, null)).getId();
    jdbc.update("update claim_request set status = 'IN_VERIFICATION' where id = ?", requestId);
    claimId = claims.save(new Claim(requestId, "CN-1", "GENERIC", "Ann", "CN-1", BigDecimal.TEN, "EUR", null, null,
        Map.of())).getId();
    jdbc.update("update claim set status = 'ROUTED', routing_mode = 'MANUAL', assignee = 'handler1',"
        + " assigned_by = 'admin1' where id = ?", claimId);

    triageTask = task(1, EngineTask.TRIAGE, null, List.of("claims-admins"), null);
    verifyTask = task(2, EngineTask.VERIFY, "handler1", List.of(), String.valueOf(claimId));
    otherHandlersTask = task(3, EngineTask.VERIFY, "handler2", List.of(), String.valueOf(claimId));
    outcomeTask = task(4, EngineTask.APPROVE_OUTCOME, "admin1", List.of(), null);
    when(engine.openTasks()).thenReturn(List.of(triageTask, verifyTask, otherHandlersTask, outcomeTask));
    for (var t : List.of(triageTask, verifyTask, otherHandlersTask, outcomeTask)) {
      when(engine.openTask(t.key())).thenReturn(Optional.of(t));
    }
  }

  private static EngineTask task(long key, String element, String assignee, List<String> groups, String claimId) {
    return new EngineTask(key, element, element, assignee, groups, 100 + key, null, REF, claimId);
  }

  // --- visibility (R-6) ---

  @Test
  @DisplayName("R-6: a handler's tasks are the ones assigned to them")
  void handlerSeesOwnTasks() {
    assertThat(tasks.myTasks(HANDLER)).extracting(EngineTask::key).containsExactly(2L);
  }

  @Test
  @DisplayName("R-2, R-6: an admin's tasks include unassigned claims-admins group tasks")
  void adminSeesOwnAndGroupTasks() {
    assertThat(tasks.myTasks(ADMIN)).extracting(EngineTask::key).containsExactly(1L, 4L);
    assertThat(tasks.myTasks(ADMIN2)).extracting(EngineTask::key).containsExactly(1L);
  }

  @Test
  @DisplayName("R-6: All tasks is for admins only")
  void allTasksAdminOnly() {
    assertThat(tasks.allTasks(ADMIN)).hasSize(4);
    assertThatThrownBy(() -> tasks.allTasks(HANDLER)).isInstanceOf(ForbiddenException.class);
  }

  @Test
  @DisplayName("R-6: task detail carries the request and its claims; a handler can't open someone else's task")
  void detail() {
    var detail = tasks.detail(HANDLER, 2);
    assertThat(detail.request().referenceNo()).isEqualTo(REF);
    assertThat(detail.claims()).singleElement().satisfies(c -> {
      assertThat(c.id()).isEqualTo(claimId);
      assertThat(c.defaultSla()).isEqualTo("PT4H");
    });
    assertThatThrownBy(() -> tasks.detail(HANDLER, 3)).isInstanceOf(ForbiddenException.class);
    assertThatThrownBy(() -> tasks.detail(HANDLER, 99)).isInstanceOf(TaskNotFoundException.class);
    assertThat(tasks.detail(ADMIN, 3).task().key()).isEqualTo(3L);
  }

  // --- claim and reassign (R-2, R-3, R-3.1) ---

  @Test
  @DisplayName("R-2: an admin claims the unassigned triage task")
  void adminClaimsTriage() {
    tasks.claim(ADMIN, 1);

    verify(engine).assign(1, "admin1", false);
  }

  @Test
  @DisplayName("R-2: claiming a task already assigned to someone else is a 409")
  void claimConflict() {
    assertThatThrownBy(() -> tasks.claim(ADMIN, 3)).isInstanceOf(TaskConflictException.class);
    verify(engine, never()).assign(anyLong(), anyString(), anyBoolean());
  }

  @Test
  @DisplayName("R-2: claiming a task you already have changes nothing")
  void claimOwnTaskIsNoOp() {
    tasks.claim(HANDLER, 2);

    verify(engine, never()).assign(anyLong(), anyString(), anyBoolean());
  }

  @Test
  @DisplayName("R-2: a handler can't claim an admin-group task")
  void handlerCannotClaimGroupTask() {
    assertThatThrownBy(() -> tasks.claim(HANDLER, 1)).isInstanceOf(ForbiddenException.class);
  }

  @Test
  @DisplayName("R-3: an admin reassigns a verification task; the claim's assignee follows")
  void adminReassigns() {
    tasks.assign(ADMIN, 2, "handler2");

    verify(engine).assign(2, "handler2", true);
    assertThat(claims.findById(claimId).orElseThrow().getAssignee()).isEqualTo("handler2");
  }

  @Test
  @DisplayName("R-7: the admin who reassigns a verification task becomes the claim's assigner, for SLA notices")
  void reassigningAdminBecomesAssigner() {
    tasks.assign(ADMIN2, 2, "handler2");

    assertThat(claims.findById(claimId).orElseThrow().getAssignedBy()).isEqualTo("admin2");
  }

  @Test
  @DisplayName("R-3, R-5.1, R-5.3: admin steps (triage, review, approve outcome) can only be assigned to admins")
  void adminStepsOnlyToAdmins() {
    var reviewTask = task(5, EngineTask.REVIEW, "admin1", List.of(), String.valueOf(claimId));
    when(engine.openTask(5)).thenReturn(Optional.of(reviewTask));

    for (long key : List.of(1L, 4L, 5L)) {
      assertThatThrownBy(() -> tasks.assign(ADMIN, key, "handler1"))
          .as("task %d", key).isInstanceOf(InvalidTaskInputException.class).hasMessageContaining("admin");
    }
    tasks.assign(ADMIN, 4, "admin2");
    verify(engine).assign(4, "admin2", true);
    verify(engine, never()).assign(anyLong(), org.mockito.ArgumentMatchers.eq("handler1"), anyBoolean());
  }

  @Test
  @DisplayName("R-3, R-5.1, R-5.3: a handler holding an admin step can't complete it")
  void handlerCannotCompleteAdminSteps() {
    var heldTriage = task(6, EngineTask.TRIAGE, "handler1", List.of("claims-admins"), null);
    var heldReview = task(7, EngineTask.REVIEW, "handler1", List.of(), String.valueOf(claimId));
    var heldOutcome = task(8, EngineTask.APPROVE_OUTCOME, "handler1", List.of(), null);
    for (var t : List.of(heldTriage, heldReview, heldOutcome)) {
      when(engine.openTask(t.key())).thenReturn(Optional.of(t));
    }

    assertThatThrownBy(() -> tasks.complete(HANDLER, 6, new CompleteTask(List.of(), null, null)))
        .isInstanceOf(ForbiddenException.class);
    assertThatThrownBy(() -> tasks.complete(HANDLER, 7, new CompleteTask(null, "APPROVED", "ok")))
        .isInstanceOf(ForbiddenException.class);
    assertThatThrownBy(() -> tasks.complete(HANDLER, 8, null)).isInstanceOf(ForbiddenException.class);
    verify(triage, never()).complete(any(), any(), any());
    verify(engine, never()).complete(anyLong(), anyMap());
  }

  @Test
  @DisplayName("R-3, R-6: only admins reassign")
  void handlerCannotReassign() {
    assertThatThrownBy(() -> tasks.assign(HANDLER, 2, "handler2")).isInstanceOf(ForbiddenException.class);
  }

  @Test
  @DisplayName("R-3.1: reassigning to an unknown or inactive user is a 400")
  void reassignToInactiveUser() {
    jdbc.update("update app_user set active = false where username = 'handler3'");

    assertThatThrownBy(() -> tasks.assign(ADMIN, 2, "handler3")).isInstanceOf(InvalidTaskInputException.class);
    assertThatThrownBy(() -> tasks.assign(ADMIN, 2, "nobody")).isInstanceOf(InvalidTaskInputException.class);
    verify(engine, never()).assign(anyLong(), anyString(), anyBoolean());
  }

  // --- completion (R-3, R-5.2, R-5.3) ---

  @Test
  @DisplayName("R-5.2: completing someone else's task, or an unclaimed one, is a 409")
  void completeRequiresAssignee() {
    var form = new CompleteTask(null, "APPROVED", "ok");
    assertThatThrownBy(() -> tasks.complete(ADMIN, 3, form)).isInstanceOf(TaskConflictException.class);
    assertThatThrownBy(() -> tasks.complete(ADMIN, 1, form)).isInstanceOf(TaskConflictException.class);
    verify(engine, never()).complete(anyLong(), anyMap());
  }

  @Test
  @DisplayName("R-5.2: a verification decision goes to Camunda with the reason and the deciding user")
  void verifyCompletion() {
    tasks.complete(HANDLER, 2, new CompleteTask(null, "REJECTED", "  receipt missing "));

    verify(engine).complete(2, Map.of("decision", "REJECTED", "reason", "receipt missing", "decidedBy", "handler1"));
  }

  @Test
  @DisplayName("R-5.2: the decision must be APPROVED or REJECTED, with a reason")
  void verifyCompletionValidated() {
    assertThatThrownBy(() -> tasks.complete(HANDLER, 2, new CompleteTask(null, "MAYBE", "x")))
        .isInstanceOf(InvalidTaskInputException.class);
    assertThatThrownBy(() -> tasks.complete(HANDLER, 2, new CompleteTask(null, "APPROVED", " ")))
        .isInstanceOf(InvalidTaskInputException.class);
    assertThatThrownBy(() -> tasks.complete(HANDLER, 2, new CompleteTask(null, "APPROVED", "x".repeat(1001))))
        .isInstanceOf(InvalidTaskInputException.class);
    verify(engine, never()).complete(anyLong(), anyMap());
  }

  @Test
  @DisplayName("R-3: completing triage hands the routes to the triage service")
  void triageCompletionDelegates() {
    var routes = List.of(new RouteInput(claimId, "AUTO", null, null));
    var claimed = task(1, EngineTask.TRIAGE, "admin1", List.of("claims-admins"), null);
    when(engine.openTask(1)).thenReturn(Optional.of(claimed));

    tasks.complete(ADMIN, 1, new CompleteTask(routes, null, null));

    verify(triage).complete(ADMIN, claimed, routes);
  }

  @Test
  @DisplayName("R-5.3: the triaging admin approves the outcome")
  void approveOutcome() {
    tasks.complete(ADMIN, 4, new CompleteTask(null, null, null));

    verify(engine).complete(4, Map.of());
  }

  // --- cancel (R-3.3) ---

  @Test
  @DisplayName("R-3.3: an admin cancels a request by publishing the cancel message")
  void cancelPublishes() {
    tasks.cancelRequest(ADMIN, REF);

    verify(engine).publishCancel(REF);
  }

  @Test
  @DisplayName("R-3.3: only admins cancel; unknown requests are 404; closed requests are 409")
  void cancelGuards() {
    assertThatThrownBy(() -> tasks.cancelRequest(HANDLER, REF)).isInstanceOf(ForbiddenException.class);
    assertThatThrownBy(() -> tasks.cancelRequest(ADMIN, "REQ-NOPE")).isInstanceOf(TaskNotFoundException.class);
    for (String closed : List.of("COMPLETED", "REJECTED", "CANCELLED")) {
      jdbc.update("update claim_request set status = ? where id = ?", closed, requestId);
      assertThatThrownBy(() -> tasks.cancelRequest(ADMIN, REF)).isInstanceOf(TaskConflictException.class);
    }
    verify(engine, never()).publishCancel(any());
  }
}
