package com.claimprocessing.process;

import static com.claimprocessing.process.ProcessTestSupport.VERIFICATION_PROCESS;
import static com.claimprocessing.process.ProcessTestSupport.completeTaskListenerJobs;
import static com.claimprocessing.process.ProcessTestSupport.start;
import static io.camunda.process.test.api.CamundaAssert.assertThat;
import static io.camunda.process.test.api.assertions.UserTaskSelectors.byElementId;
import static org.assertj.core.api.Assertions.assertThat;

import io.camunda.client.CamundaClient;
import io.camunda.client.api.response.ProcessInstanceEvent;
import io.camunda.process.test.api.CamundaProcessTestContext;
import io.camunda.process.test.api.CamundaSpringProcessTest;
import io.camunda.process.test.api.mock.JobWorkerMockBuilder.JobWorkerMock;
import java.time.Duration;
import java.util.HashMap;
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
class ClaimVerificationProcessTest {

  @Autowired CamundaClient client;
  @Autowired CamundaProcessTestContext ctx;

  JobWorkerMock slaNotifier;

  @BeforeEach
  void mockWorkers() {
    completeTaskListenerJobs(ctx);
    slaNotifier = ctx.mockJobWorker("notify-sla-breach").thenComplete();
  }

  private ProcessInstanceEvent startVerification(String mode, String assignee) {
    Map<String, Object> vars = new HashMap<>();
    vars.put("requestId", "REQ-1");
    vars.put("claimId", "C-1");
    vars.put("mode", mode);
    vars.put("assignee", assignee);
    vars.put("assignedBy", "admin1");
    vars.put("slaDuration", "PT1H");
    vars.put("dmnDecisionId", "auto-verify-generic");
    vars.put("ruleInputs", Map.of("amount", 50, "currency", "EUR", "daysSinceIncident", 3));
    return start(client, VERIFICATION_PROCESS, vars);
  }

  @Test
  @DisplayName("R-5.1: AUTO approved returns the rules decision, decided by system")
  void autoApprovedReturnsDecision() {
    ctx.mockDmnDecision("auto-verify-generic", Map.of("decision", "APPROVED", "reason", "Below limit"));

    var pi = startVerification("AUTO", null);

    assertThat(pi)
        .isCompleted()
        .hasCompletedElementsInOrder(
            "Event_claimRouted", "Task_evaluateClaimRules", "Event_claimVerified")
        .hasNotActivatedElements("Task_verifyClaim", "Task_reviewClaim")
        .hasVariable("decision", "APPROVED")
        .hasVariable("reason", "Below limit")
        .hasVariable("decidedBy", "system");
  }

  @Test
  @DisplayName("R-5.1: AUTO rejected returns the rules decision")
  void autoRejectedReturnsDecision() {
    ctx.mockDmnDecision("auto-verify-generic", Map.of("decision", "REJECTED", "reason", "Too old"));

    var pi = startVerification("AUTO", null);

    assertThat(pi).isCompleted().hasVariable("decision", "REJECTED").hasVariable("decidedBy", "system");
  }

  @Test
  @DisplayName("R-5.1: AUTO inconclusive goes to manual review by the triaging admin")
  void autoInconclusiveGoesToAdminReview() {
    ctx.mockDmnDecision("auto-verify-generic", Map.of("decision", "INCONCLUSIVE", "reason", "No rule"));

    var pi = startVerification("AUTO", null);

    assertThat(pi).isActive().hasActiveElements("Task_reviewClaim");
    assertThat(byElementId("Task_reviewClaim")).hasAssignee("admin1");

    ctx.completeUserTask(
        byElementId("Task_reviewClaim"),
        Map.of("decision", "APPROVED", "reason", "Checked by hand", "decidedBy", "admin1"));

    assertThat(pi).isCompleted().hasVariable("decision", "APPROVED").hasVariable("decidedBy", "admin1");
  }

  @Test
  @DisplayName("R-3: MANUAL creates a verify task assigned to the chosen user")
  void manualTaskAssignedToChosenUser() {
    var pi = startVerification("MANUAL", "handler1");

    assertThat(pi).isActive().hasActiveElements("Task_verifyClaim");
    assertThat(byElementId("Task_verifyClaim")).hasAssignee("handler1").hasName("Verify claim");

    ctx.completeUserTask(
        byElementId("Task_verifyClaim"),
        Map.of("decision", "REJECTED", "reason", "Missing receipt", "decidedBy", "handler1"));

    assertThat(pi)
        .isCompleted()
        .hasNotActivatedElements("Task_evaluateClaimRules", "Task_reviewClaim")
        .hasVariable("decision", "REJECTED")
        .hasVariable("decidedBy", "handler1");
  }

  @Test
  @DisplayName("Default flow: an unknown mode goes to manual review by the triaging admin")
  void unknownModeGoesToAdminReview() {
    var pi = startVerification("SOMETHING_ELSE", null);

    assertThat(pi).isActive().hasActiveElements("Task_reviewClaim");
    assertThat(byElementId("Task_reviewClaim")).hasAssignee("admin1");
  }

  @Test
  @DisplayName("R-7: verification SLA breach notifies once and keeps the task open")
  void verificationSlaBreachNotifiesButKeepsTask() {
    var pi = startVerification("MANUAL", "handler1");
    assertThat(pi).hasActiveElements("Task_verifyClaim");

    ctx.increaseTime(Duration.ofHours(2));

    assertThat(pi)
        .isActive()
        .hasCompletedElements("Event_verificationSlaBreached", "Task_notifyVerificationSla")
        .hasActiveElements("Task_verifyClaim");
    assertThat(slaNotifier.getInvocations()).isEqualTo(1);
  }

  @Test
  @DisplayName("R-7: review SLA breach notifies and keeps the review task open")
  void reviewSlaBreachNotifiesButKeepsTask() {
    var pi = startVerification("SOMETHING_ELSE", null);
    assertThat(pi).hasActiveElements("Task_reviewClaim");

    ctx.increaseTime(Duration.ofHours(2));

    assertThat(pi)
        .hasCompletedElements("Task_notifyReviewSla")
        .hasActiveElements("Task_reviewClaim");
    assertThat(slaNotifier.getInvocations()).isEqualTo(1);
  }
}
