package com.claimprocessing.process;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.claimprocessing.TestcontainersConfiguration;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.CurrentUser.Role;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.ClaimStatus;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.intake.IncomingDocument;
import com.claimprocessing.intake.IncomingRequest;
import com.claimprocessing.intake.RequestIntakeService;
import com.claimprocessing.tasks.EngineTask;
import com.claimprocessing.tasks.TaskConflictException;
import com.claimprocessing.tasks.TaskForms.CompleteTask;
import com.claimprocessing.tasks.TaskForms.RouteInput;
import com.claimprocessing.tasks.TaskService;
import io.camunda.process.test.api.CamundaSpringProcessTest;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Optional;
import javax.sql.DataSource;
import org.awaitility.core.ConditionFactory;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * The tasks facade end to end: real intake, real Camunda, real workers and the real DMN. Task
 * lists come from Camunda's search, which trails the engine slightly, so reads are awaited.
 */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
@CamundaSpringProcessTest
class TasksProcessTest {

  static final CurrentUser ADMIN = new CurrentUser("admin1", "Avery Admin", Role.ADMIN);
  static final CurrentUser HANDLER1 = new CurrentUser("handler1", "Casey Handler", Role.HANDLER);
  static final CurrentUser HANDLER2 = new CurrentUser("handler2", "Drew Handler", Role.HANDLER);

  static final String CSV = """
      claim_number,claim_type,claimant_name,claimant_ref,amount,currency
      CN-1,GENERIC,Ann,CUST-1,800,EUR
      CN-2,GENERIC,Bo,CUST-2,45,EUR
      """;

  @Autowired RequestIntakeService intake;
  @Autowired TaskService tasks;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;

  String ref;
  long bigClaim;
  long smallClaim;

  @BeforeEach
  void ingest() {
    var jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    jdbc.update("delete from notification");
    jdbc.update("update app_user set active = true");
    var doc = new IncomingDocument("claims.csv", "text/csv", CSV.getBytes(StandardCharsets.UTF_8));
    ref = intake.ingest(IncomingRequest.upload("admin1", List.of(doc))).referenceNo();
    var saved = claims.findByRequestIdOrderById(requests.findByReferenceNo(ref).orElseThrow().getId());
    bigClaim = saved.get(0).getId();
    smallClaim = saved.get(1).getId();
  }

  /** Real workers start polling before the test runtime is ready (see TESTING.md), so allow 30 s. */
  private static ConditionFactory eventually() {
    return await().atMost(Duration.ofSeconds(30)).pollInterval(Duration.ofMillis(250));
  }

  private EngineTask awaitTask(CurrentUser user, String elementId, String claimId) {
    return eventually().until(() -> find(user, elementId, claimId), Optional::isPresent).orElseThrow();
  }

  private Optional<EngineTask> find(CurrentUser user, String elementId, String claimId) {
    return tasks.myTasks(user).stream()
        .filter(t -> ref.equals(t.requestId()) && t.elementId().equals(elementId))
        .filter(t -> claimId == null || claimId.equals(t.claimId()))
        .findFirst();
  }

  /** Completing needs Camunda's search to show the claim first; retry while it still conflicts. */
  private void completeOnceAssigned(CurrentUser user, long key, CompleteTask form) {
    eventually().ignoreExceptionsInstanceOf(TaskConflictException.class).until(() -> {
      tasks.complete(user, key, form);
      return true;
    });
  }

  private void triage(RouteInput... routes) {
    var triageTask = awaitTask(ADMIN, EngineTask.TRIAGE, null);
    tasks.claim(ADMIN, triageTask.key());
    completeOnceAssigned(ADMIN, triageTask.key(), new CompleteTask(List.of(routes), null, null));
  }

  private RequestStatus requestStatus() {
    return requests.findByReferenceNo(ref).orElseThrow().getStatus();
  }

  @Test
  @DisplayName("R-2, R-3, R-5, R-5.3: claim triage, route AUTO + MANUAL, verify, approve outcome -> completed")
  void fullRoundTrip() {
    triage(new RouteInput(bigClaim, "MANUAL", "handler1", null), new RouteInput(smallClaim, "AUTO", null, null));

    var verify = awaitTask(HANDLER1, EngineTask.VERIFY, String.valueOf(bigClaim));
    tasks.complete(HANDLER1, verify.key(), new CompleteTask(null, "REJECTED", "over the limit"));

    var outcome = awaitTask(ADMIN, EngineTask.APPROVE_OUTCOME, null);
    tasks.complete(ADMIN, outcome.key(), new CompleteTask(null, null, null));

    eventually().untilAsserted(() -> assertThat(requestStatus()).isEqualTo(RequestStatus.COMPLETED));
    var request = requests.findByReferenceNo(ref).orElseThrow();
    assertThat(request.getTriagedBy()).isEqualTo("admin1");
    assertThat(request.getApprovedCount()).as("AUTO, GENERIC rules: 45 EUR is approved").isEqualTo(1);
    assertThat(request.getRejectedCount()).isEqualTo(1);
    assertThat(claims.findById(bigClaim).orElseThrow().getDecidedBy()).isEqualTo("handler1");
  }

  @Test
  @DisplayName("R-3, R-6: an admin reassigns a verification task; it moves to the new handler's list")
  void reassignMovesTask() {
    triage(new RouteInput(bigClaim, "MANUAL", "handler1", null));
    var verify = awaitTask(HANDLER1, EngineTask.VERIFY, String.valueOf(bigClaim));

    tasks.assign(ADMIN, verify.key(), "handler2");

    awaitTask(HANDLER2, EngineTask.VERIFY, String.valueOf(bigClaim));
    eventually().untilAsserted(() ->
        assertThat(find(HANDLER1, EngineTask.VERIFY, String.valueOf(bigClaim))).isEmpty());
    assertThat(claims.findById(bigClaim).orElseThrow().getAssignee()).isEqualTo("handler2");
  }

  @Test
  @DisplayName("R-3.3: cancelling during verification ends the work and cancels the request and its claims")
  void cancelDuringVerification() {
    triage(new RouteInput(bigClaim, "MANUAL", "handler1", null), new RouteInput(smallClaim, "MANUAL", "handler2", null));
    awaitTask(HANDLER1, EngineTask.VERIFY, String.valueOf(bigClaim));

    tasks.cancelRequest(ADMIN, ref);

    eventually().untilAsserted(() -> assertThat(requestStatus()).isEqualTo(RequestStatus.CANCELLED));
    assertThat(claims.findAllById(List.of(bigClaim, smallClaim)))
        .extracting(Claim::getStatus).containsOnly(ClaimStatus.CANCELLED);
    eventually().untilAsserted(() -> assertThat(find(HANDLER1, EngineTask.VERIFY, null)).isEmpty());
  }
}
