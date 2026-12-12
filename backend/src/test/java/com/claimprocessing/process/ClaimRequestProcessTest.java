package com.claimprocessing.process;

import static com.claimprocessing.process.ProcessTestSupport.REQUEST_PROCESS;
import static com.claimprocessing.process.ProcessTestSupport.VERIFICATION_PROCESS;
import static com.claimprocessing.process.ProcessTestSupport.completeTaskListenerJobs;
import static com.claimprocessing.process.ProcessTestSupport.publishCancel;
import static com.claimprocessing.process.ProcessTestSupport.route;
import static com.claimprocessing.process.ProcessTestSupport.start;
import static io.camunda.process.test.api.CamundaAssert.assertThat;
import static io.camunda.process.test.api.assertions.UserTaskSelectors.byElementId;
import static org.assertj.core.api.Assertions.assertThat;

import io.camunda.client.CamundaClient;
import io.camunda.client.api.response.ProcessInstanceEvent;
import io.camunda.process.test.api.CamundaProcessTestContext;
import io.camunda.process.test.api.CamundaSpringProcessTest;
import io.camunda.process.test.api.assertions.ProcessInstanceSelectors;
import io.camunda.process.test.api.mock.JobWorkerMockBuilder.JobWorkerMock;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import com.claimprocessing.TestcontainersConfiguration;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

@SpringBootTest(properties = "camunda.client.worker.defaults.enabled=false") // path tests: mocked workers only
@Import(TestcontainersConfiguration.class)
@CamundaSpringProcessTest
class ClaimRequestProcessTest {

  static final String REQUEST_ID = "REQ-1";

  @Autowired CamundaClient client;
  @Autowired CamundaProcessTestContext ctx;

  JobWorkerMock recordDecision;
  JobWorkerMock revertDecision;
  JobWorkerMock finalizeRequest;
  JobWorkerMock markRejected;
  JobWorkerMock markCancelled;
  JobWorkerMock notifyOverdueTriage;

  @BeforeEach
  void mockWorkers() {
    completeTaskListenerJobs(ctx);
    recordDecision = ctx.mockJobWorker("record-decision").thenComplete();
    revertDecision = ctx.mockJobWorker("revert-decision").thenComplete();
    finalizeRequest = ctx.mockJobWorker("finalize-request").thenComplete();
    markRejected = ctx.mockJobWorker("mark-request-rejected").thenComplete();
    markCancelled = ctx.mockJobWorker("mark-request-cancelled").thenComplete();
    notifyOverdueTriage = ctx.mockJobWorker("notify-overdue-triage").thenComplete();
    ctx.mockJobWorker("notify-sla-breach").thenComplete();
  }

  private ProcessInstanceEvent startRequest() {
    return start(
        client,
        REQUEST_PROCESS,
        Map.of("requestId", REQUEST_ID, "triageSla", "PT4H", "outcomeSla", "PT4H"));
  }

  private void triage(List<Map<String, Object>> routes) {
    ctx.completeUserTask(
        byElementId("Task_triageClaims"), Map.of("claimRoutes", routes, "triagedBy", "admin1"));
  }

  /** Child stub: every verification approves, decided by the claim's assignee. */
  private void verificationsApprove() {
    ctx.mockChildProcess(
        VERIFICATION_PROCESS,
        vars -> Map.of("decision", "APPROVED", "reason", "ok", "decidedBy", "handler1"));
  }

  private List<Map<String, Object>> threeRoutes() {
    return List.of(
        route("C-1", "AUTO", null), route("C-2", "MANUAL", "handler1"), route("C-3", "MANUAL", "handler2"));
  }

  @Test
  @DisplayName("R-2, R-4: a new request lands as a triage task for claims-admins")
  void triageCreatedForAdminGroup() {
    var pi = startRequest();

    assertThat(pi).isActive().hasActiveElements("Task_triageClaims");
    assertThat(byElementId("Task_triageClaims"))
        .hasName("Triage claims")
        .hasCandidateGroup("claims-admins");
  }

  @Test
  @DisplayName("R-3.2: triage with no routed claims rejects the request")
  void emptyRoutesRejectsRequest() {
    var pi = startRequest();

    triage(List.of());

    assertThat(pi)
        .isCompleted()
        .hasCompletedElements("Task_markRequestRejected", "Event_requestRejected")
        .hasNotActivatedElements("Task_verifyClaim");
    assertThat(markRejected.getInvocations()).isEqualTo(1);
  }

  @Test
  @DisplayName("R-3, R-5: one verification subprocess per routed claim")
  void fansOutOneVerificationPerClaim() {
    verificationsApprove();
    var pi = startRequest();

    triage(threeRoutes());

    // One result per routed claim, keyed by its own claimId (the MI body itself also
    // carries the element id, so counting element instances would over-count by one).
    assertThat(pi)
        .hasVariableSatisfies(
            "verificationResults",
            List.class,
            results ->
                assertThat(results)
                    .extracting(r -> ((Map<?, ?>) r).get("claimId"))
                    .containsExactly("C-1", "C-2", "C-3"));
  }

  @Test
  @DisplayName("R-5.3: each decision is recorded, then the triaging admin approves the outcome")
  void recordsEachDecisionThenAwaitsOutcomeApproval() {
    verificationsApprove();
    var pi = startRequest();

    triage(threeRoutes());

    assertThat(pi).isActive().hasActiveElements("Task_approveOutcome");
    assertThat(byElementId("Task_approveOutcome")).hasAssignee("admin1");
    assertThat(recordDecision.getInvocations()).isEqualTo(3);
    assertThat(pi)
        .hasVariableSatisfies(
            "verificationResults",
            List.class,
            results -> assertThat(results).hasSize(3));
  }

  @Test
  @DisplayName("R-5.3: approving the outcome finalizes and completes the request")
  void approvedOutcomeFinalizesRequest() {
    verificationsApprove();
    var pi = startRequest();
    triage(threeRoutes());

    ctx.completeUserTask(byElementId("Task_approveOutcome"));

    assertThat(pi)
        .isCompleted()
        .hasCompletedElements("Task_finalizeRequest", "Event_requestCompleted");
    assertThat(finalizeRequest.getInvocations()).isEqualTo(1);
    assertThat(revertDecision.getInvocations()).isZero();
  }

  @Test
  @DisplayName("R-3.3: cancelling during outcome approval reverts every recorded decision")
  void cancelDuringOutcomeApprovalRevertsRecordedDecisions() {
    verificationsApprove();
    var pi = startRequest();
    triage(threeRoutes());
    assertThat(pi).hasActiveElements("Task_approveOutcome");

    publishCancel(client, REQUEST_ID);

    assertThat(pi)
        .isCompleted()
        .hasTerminatedElements("Task_approveOutcome")
        .hasCompletedElements(
            "Event_cancelRequested",
            "Event_revertRecordedDecisions",
            "Task_markRequestCancelled",
            "Event_requestCancelled")
        .hasNotActivatedElements("Task_finalizeRequest");
    assertThat(revertDecision.getInvocations()).isEqualTo(3);
    assertThat(markCancelled.getInvocations()).isEqualTo(1);
  }

  @Test
  @DisplayName("R-3.3: cancelling during verification terminates children without compensation")
  void cancelDuringVerificationTerminatesChildrenWithoutCompensation() {
    var pi = startRequest();
    triage(List.of(route("C-1", "MANUAL", "handler1"), route("C-2", "MANUAL", "handler2")));
    assertThat(pi).hasActiveElements("Task_verifyClaim");
    assertThat(ProcessInstanceSelectors.byParentProcessInstanceKey(pi.getProcessInstanceKey()))
        .isActive()
        .hasActiveElements("Task_verifyClaim");

    publishCancel(client, REQUEST_ID);

    assertThat(pi)
        .isCompleted()
        .hasTerminatedElements("Task_verifyClaim")
        .hasCompletedElements("Task_markRequestCancelled", "Event_requestCancelled")
        .hasNotActivatedElements("Task_recordDecision");
    assertThat(ProcessInstanceSelectors.byParentProcessInstanceKey(pi.getProcessInstanceKey()))
        .isTerminated();
    assertThat(revertDecision.getInvocations()).isZero();
    assertThat(recordDecision.getInvocations()).isZero();
  }

  @Test
  @DisplayName("R-7.1: triage SLA breach notifies admins and keeps the triage task open")
  void triageSlaBreachNotifiesAdmins() {
    var pi = startRequest();
    assertThat(pi).hasActiveElements("Task_triageClaims");

    ctx.increaseTime(Duration.ofHours(5));

    assertThat(pi)
        .isActive()
        .hasCompletedElements("Event_triageSlaBreached", "Task_notifyOverdueTriage")
        .hasActiveElements("Task_triageClaims");
    assertThat(notifyOverdueTriage.getInvocations()).isEqualTo(1);
  }
}
