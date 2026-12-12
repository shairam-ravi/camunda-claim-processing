package com.claimprocessing.process;

import static com.claimprocessing.process.ProcessTestSupport.REQUEST_PROCESS;
import static com.claimprocessing.process.ProcessTestSupport.VERIFICATION_PROCESS;
import static com.claimprocessing.process.ProcessTestSupport.completeTaskListenerJobs;
import static com.claimprocessing.process.ProcessTestSupport.publishCancel;
import static com.claimprocessing.process.ProcessTestSupport.start;
import static io.camunda.process.test.api.CamundaAssert.assertThat;
import static io.camunda.process.test.api.assertions.UserTaskSelectors.byElementId;
import static org.assertj.core.api.Assertions.assertThat;

import com.claimprocessing.TestcontainersConfiguration;
import com.claimprocessing.claims.Channel;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.ClaimStatus;
import com.claimprocessing.claims.RequestStatus;
import io.camunda.client.CamundaClient;
import io.camunda.client.api.response.ProcessInstanceEvent;
import io.camunda.process.test.api.CamundaProcessTestContext;
import io.camunda.process.test.api.CamundaSpringProcessTest;
import java.math.BigDecimal;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * The real step-5 workers (record-decision, revert-decision, finalize-request,
 * mark-request-*) driven by the real claim-request BPMN against Postgres. The verification child
 * is mocked. The notification job types have CPT mocks as well as the real step-6 workers; either
 * may complete a job, and notifications are not asserted here (see {@link NotificationsProcessTest}).
 * Path coverage with mocked workers is in {@link ClaimRequestProcessTest}.
 */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
@CamundaSpringProcessTest
class ClaimRequestWorkersProcessTest {

  @Autowired CamundaClient client;
  @Autowired CamundaProcessTestContext ctx;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;

  JdbcTemplate jdbc;
  String ref;
  List<Long> claimIds;

  @BeforeEach
  void seed() {
    completeTaskListenerJobs(ctx);
    ctx.mockJobWorker("notify-overdue-triage").thenComplete();
    ctx.mockJobWorker("notify-sla-breach").thenComplete();

    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    ref = "REQ-IT-" + System.nanoTime();
    long requestId = requests.save(new ClaimRequest(ref, Channel.UPLOAD, "admin1", null, null)).getId();
    jdbc.update("update claim_request set status = 'TRIAGE' where id = ?", requestId); // as intake leaves it
    claimIds = List.of(newClaim(requestId, "CN-1"), newClaim(requestId, "CN-2"), newClaim(requestId, "CN-3"));
  }

  private long newClaim(long requestId, String number) {
    return claims.save(new Claim(requestId, number, "GENERIC", "Ann", number, new BigDecimal("50.00"), "EUR",
        null, null, Map.of())).getId();
  }

  /** Child stub: the last claim is rejected, the others approved. */
  private void verificationsDecide() {
    String rejected = String.valueOf(claimIds.getLast());
    ctx.mockChildProcess(VERIFICATION_PROCESS, vars ->
        rejected.equals(String.valueOf(vars.get("claimId")))
            ? Map.of("decision", "REJECTED", "reason", "over limit", "decidedBy", "system")
            : Map.of("decision", "APPROVED", "reason", "ok", "decidedBy", "handler1"));
  }

  private ProcessInstanceEvent startAndTriage(List<Long> routedClaims) {
    var pi = start(client, REQUEST_PROCESS, Map.of("requestId", ref, "triageSla", "PT4H", "outcomeSla", "PT4H"));
    List<Map<String, Object>> routes = routedClaims.stream().map(ClaimRequestWorkersProcessTest::route).toList();
    ctx.completeUserTask(byElementId("Task_triageClaims"), Map.of("claimRoutes", routes, "triagedBy", "admin1"));
    return pi;
  }

  private static Map<String, Object> route(long claimId) {
    var route = new HashMap<String, Object>();
    route.put("claimId", claimId);
    route.put("mode", "MANUAL");
    route.put("assignee", "handler1");
    route.put("slaDuration", "PT1H");
    route.put("dmnDecisionId", "auto-verify-generic");
    route.put("ruleInputs", Map.of("amount", 50, "currency", "EUR", "daysSinceIncident", 3));
    return route;
  }

  private int events(String type) {
    return jdbc.queryForObject("select count(*) from claim_event where type = ?", Integer.class, type);
  }

  private List<Claim> savedClaims() {
    return claims.findAllById(claimIds);
  }

  @Test
  @DisplayName("R-5.3, O-1: real record-decision persists each decision; approving the outcome finalizes with counts")
  void recordsDecisionsThenFinalizes() {
    verificationsDecide();
    var pi = startAndTriage(claimIds);

    assertThat(pi).isActive().hasActiveElements("Task_approveOutcome");
    assertThat(savedClaims())
        .extracting(c -> c.getStatus() + ":" + c.getDecision())
        .containsExactlyInAnyOrder("DECIDED:APPROVED", "DECIDED:APPROVED", "DECIDED:REJECTED");
    assertThat(events("DECISION_RECORDED")).isEqualTo(3);
    assertThat(requests.findByReferenceNo(ref).orElseThrow().getStatus())
        .isEqualTo(RequestStatus.AWAITING_APPROVAL);

    ctx.completeUserTask(byElementId("Task_approveOutcome"));

    assertThat(pi).isCompleted().hasCompletedElements("Event_requestCompleted");
    var request = requests.findByReferenceNo(ref).orElseThrow();
    assertThat(request.getStatus()).isEqualTo(RequestStatus.COMPLETED);
    assertThat(request.getApprovedCount()).isEqualTo(2);
    assertThat(request.getRejectedCount()).isEqualTo(1);
  }

  @Test
  @DisplayName("R-3.3, O-1: cancel during outcome approval: compensation reverts every recorded decision in the database")
  void cancelDuringOutcomeApprovalRevertsDecisionsInDatabase() {
    verificationsDecide();
    var pi = startAndTriage(claimIds);
    assertThat(pi).hasActiveElements("Task_approveOutcome");

    publishCancel(client, ref);

    assertThat(pi).isCompleted().hasCompletedElements("Event_requestCancelled");
    assertThat(events("DECISION_REVERTED")).isEqualTo(3);
    assertThat(savedClaims()).allSatisfy(c -> {
      assertThat(c.getStatus()).isEqualTo(ClaimStatus.CANCELLED);
      assertThat(c.getDecision()).isNull();
      assertThat(c.getDecidedAt()).isNull();
    });
    assertThat(requests.findByReferenceNo(ref).orElseThrow().getStatus()).isEqualTo(RequestStatus.CANCELLED);
    assertThat(jdbc.queryForList(
            "select from_status || '>' || to_status from request_event order by id", String.class))
        .as("O-1: every request status change audited")
        .containsExactly("TRIAGE>AWAITING_APPROVAL", "AWAITING_APPROVAL>CANCELLED");
  }

  @Test
  @DisplayName("R-3.2: real mark-request-rejected rejects the request when nothing is routed")
  void emptyTriageRejectsRequest() {
    var pi = startAndTriage(List.of());

    assertThat(pi).isCompleted().hasCompletedElements("Event_requestRejected");
    assertThat(requests.findByReferenceNo(ref).orElseThrow().getStatus()).isEqualTo(RequestStatus.REJECTED);
  }

  @Test
  @DisplayName("O-2: a technical failure in record-decision becomes an incident after its retries")
  void technicalFailureBecomesIncident() {
    long foreignRequest = requests.save(
        new ClaimRequest(ref + "X", Channel.UPLOAD, "admin1", null, null)).getId();
    long foreignClaim = newClaim(foreignRequest, "CN-9");
    ctx.mockChildProcess(VERIFICATION_PROCESS,
        Map.of("decision", "APPROVED", "reason", "ok", "decidedBy", "handler1"));

    var pi = startAndTriage(List.of(foreignClaim));

    assertThat(pi).isActive().hasActiveIncidents();
    assertThat(events("DECISION_RECORDED")).isZero();
  }
}
