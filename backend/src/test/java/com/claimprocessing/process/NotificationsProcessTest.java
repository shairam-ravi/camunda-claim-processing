package com.claimprocessing.process;

import static com.claimprocessing.process.ProcessTestSupport.REQUEST_PROCESS;
import static com.claimprocessing.process.ProcessTestSupport.VERIFICATION_PROCESS;
import static com.claimprocessing.process.ProcessTestSupport.start;
import static io.camunda.process.test.api.CamundaAssert.assertThat;
import static io.camunda.process.test.api.assertions.UserTaskSelectors.byElementId;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import com.claimprocessing.TestcontainersConfiguration;
import com.claimprocessing.claims.Channel;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import io.camunda.client.CamundaClient;
import io.camunda.process.test.api.CamundaAssert;
import io.camunda.process.test.api.CamundaProcessTestContext;
import io.camunda.process.test.api.CamundaSpringProcessTest;
import java.math.BigDecimal;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * The real step-6 notification workers (task-notify, notify-sla-breach, notify-overdue-triage)
 * driven by the real BPMN, with the clock moved past the SLAs. Notifications are read from
 * Postgres as "recipient:type".
 */
@SpringBootTest
@Import(TestcontainersConfiguration.class)
@CamundaSpringProcessTest
class NotificationsProcessTest {

  @Autowired CamundaClient client;
  @Autowired CamundaProcessTestContext ctx;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;

  JdbcTemplate jdbc;
  String ref;
  long claimId;

  /**
   * The real workers start polling before the CPT runtime is ready; their first long-poll hangs
   * until its 11 s socket timeout, then they poll again. The default 10 s wait can expire on the
   * first test of the class, so wait longer here. Assertions are unchanged.
   */
  @BeforeAll
  static void allowForWorkerWarmUp() {
    CamundaAssert.setAssertionTimeout(Duration.ofSeconds(30));
  }

  @AfterAll
  static void restoreTimeout() {
    CamundaAssert.setAssertionTimeout(CamundaAssert.DEFAULT_ASSERTION_TIMEOUT);
  }

  @BeforeEach
  void seed() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from notification");
    jdbc.update("delete from claim_request");
    jdbc.update("update app_user set active = true");
    ref = "REQ-NT-" + System.nanoTime();
    long requestId = requests.save(new ClaimRequest(ref, Channel.UPLOAD, "admin1", null, null)).getId();
    jdbc.update("update claim_request set status = 'TRIAGE' where id = ?", requestId);
    claimId = claims.save(new Claim(requestId, "CN-1", "GENERIC", "Ann", "CN-1", new BigDecimal("50.00"), "EUR",
        null, null, Map.of())).getId();
  }

  private List<String> notifications() {
    return jdbc.queryForList("select recipient || ':' || type from notification order by id", String.class);
  }

  private io.camunda.client.api.response.ProcessInstanceEvent startVerification(String mode) {
    Map<String, Object> vars = new HashMap<>();
    vars.put("requestId", ref);
    vars.put("claimId", claimId);
    vars.put("mode", mode);
    vars.put("assignee", "handler1");
    vars.put("assignedBy", "admin1");
    vars.put("slaDuration", "PT1H");
    vars.put("dmnDecisionId", "auto-verify-generic");
    vars.put("ruleInputs", Map.of("amount", 50, "currency", "EUR", "daysSinceIncident", 3));
    return start(client, VERIFICATION_PROCESS, vars);
  }

  @Test
  @DisplayName("R-2, R-4: the new triage task notifies every admin once")
  void triageTaskNotifiesAdmins() {
    start(client, REQUEST_PROCESS, Map.of("requestId", ref, "triageSla", "PT4H", "outcomeSla", "PT4H"));
    assertThat(byElementId("Task_triageClaims")).isCreated();

    await().untilAsserted(() ->
        assertThat(notifications()).containsExactlyInAnyOrder("admin1:TASK_CREATED", "admin2:TASK_CREATED"));
  }

  @Test
  @DisplayName("R-4: a task created with an assignee notifies that assignee exactly once")
  void assignedTaskNotifiesAssigneeOnce() {
    startVerification("MANUAL");
    assertThat(byElementId("Task_verifyClaim")).isCreated().hasAssignee("handler1");

    await().untilAsserted(() -> assertThat(notifications()).containsExactly("handler1:TASK_ASSIGNED"));
    assertThat(jdbc.queryForObject("select ref from notification", String.class)).isEqualTo(String.valueOf(claimId));
  }

  @Test
  @DisplayName("R-7: verification SLA breach notifies assignee and assigning admin, flags the claim, keeps the task")
  void verificationSlaBreach() {
    var pi = startVerification("MANUAL");
    assertThat(byElementId("Task_verifyClaim")).isCreated();

    ctx.increaseTime(Duration.ofHours(2));

    assertThat(pi).hasCompletedElements("Task_notifyVerificationSla").hasActiveElements("Task_verifyClaim");
    assertThat(notifications()).containsExactlyInAnyOrder(
        "handler1:TASK_ASSIGNED", "handler1:SLA_BREACH", "admin1:SLA_BREACH");
    assertThat(claims.findById(claimId).orElseThrow().isSlaBreached()).isTrue();
  }

  @Test
  @DisplayName("R-7: review SLA breach notifies the reviewing admin (the current assignee), not the original handler")
  void reviewSlaBreachUsesCurrentAssignee() {
    var pi = startVerification("SOMETHING_ELSE");
    assertThat(byElementId("Task_reviewClaim")).isCreated().hasAssignee("admin1");

    ctx.increaseTime(Duration.ofHours(2));

    assertThat(pi).hasCompletedElements("Task_notifyReviewSla");
    assertThat(notifications()).containsExactlyInAnyOrder("admin1:TASK_ASSIGNED", "admin1:SLA_BREACH");
  }

  @Test
  @DisplayName("R-7.1: overdue triage notifies every admin; the triage task stays open")
  void overdueTriageNotifiesAdmins() {
    var pi = start(client, REQUEST_PROCESS, Map.of("requestId", ref, "triageSla", "PT1H", "outcomeSla", "PT4H"));
    assertThat(byElementId("Task_triageClaims")).isCreated();

    ctx.increaseTime(Duration.ofHours(2));

    assertThat(pi).hasCompletedElements("Task_notifyOverdueTriage").hasActiveElements("Task_triageClaims");
    assertThat(notifications()).containsExactlyInAnyOrder(
        "admin1:TASK_CREATED", "admin2:TASK_CREATED", "admin1:TRIAGE_OVERDUE", "admin2:TRIAGE_OVERDUE");
  }
}
