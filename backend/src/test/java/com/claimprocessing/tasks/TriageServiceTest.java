package com.claimprocessing.tasks;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import com.claimprocessing.TestcontainersConfiguration;
import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.CurrentUser.Role;
import com.claimprocessing.claims.Channel;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.ClaimStatus;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.claims.RequestStatusService;
import com.claimprocessing.tasks.TaskForms.RouteInput;
import com.claimprocessing.workers.ClaimEvents;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Triage completion: validation, routing side effects and the variables handed to Camunda (R-3, R-3.1, R-3.2, D-4). */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Import({TestcontainersConfiguration.class, TriageService.class, ClaimEvents.class, RequestStatusService.class,
    AppUsers.class})
class TriageServiceTest {

  static final String REF = "REQ-20261212-TRI001";
  static final long TASK_KEY = 9100L;
  static final CurrentUser ADMIN = new CurrentUser("admin1", "Avery Admin", Role.ADMIN);

  @Autowired TriageService triage;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;
  @MockitoBean TaskEngine engine;

  JdbcTemplate jdbc;
  long requestId;
  long insurance;
  long expense;
  long pet;

  @BeforeEach
  void seed() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    jdbc.update("update app_user set active = true");
    requestId = requests.save(new ClaimRequest(REF, Channel.UPLOAD, "admin1", null, null)).getId();
    jdbc.update("update claim_request set status = 'TRIAGE' where id = ?", requestId);
    insurance = claim("CN-1", "INSURANCE", "800.00", LocalDate.now().minusDays(10));
    expense = claim("CN-2", "EXPENSE", "45.00", null);
    pet = claim("CN-3", "PET", "120.00", LocalDate.now().minusDays(2));
  }

  private long claim(String number, String type, String amount, LocalDate incident) {
    return claims.save(new Claim(requestId, number, type, "Ann", number, new BigDecimal(amount), "EUR", incident,
        null, Map.of())).getId();
  }

  private EngineTask task() {
    return new EngineTask(TASK_KEY, EngineTask.TRIAGE, "Triage claims", "admin1", List.of("claims-admins"), 1L,
        null, REF, null);
  }

  @SuppressWarnings("unchecked")
  private Map<String, Object> completedVariables() {
    ArgumentCaptor<Map<String, Object>> captor = ArgumentCaptor.forClass(Map.class);
    verify(engine).complete(eq(TASK_KEY), captor.capture());
    return captor.getValue();
  }

  @SuppressWarnings("unchecked")
  private static Map<String, Object> routeFor(Map<String, Object> vars, long claimId) {
    return ((List<Map<String, Object>>) vars.get("claimRoutes")).stream()
        .filter(r -> r.get("claimId").equals(claimId))
        .findFirst()
        .orElseThrow();
  }

  private void assertRejected(List<RouteInput> routes, String messagePart) {
    assertThatThrownBy(() -> triage.complete(ADMIN, task(), routes))
        .isInstanceOf(InvalidTaskInputException.class)
        .hasMessageContaining(messagePart);
    verify(engine, never()).complete(anyLong(), anyMap());
    assertThat(claims.findById(insurance).orElseThrow().getStatus()).isEqualTo(ClaimStatus.RECEIVED);
  }

  @Test
  @DisplayName("R-3, D-4: routes go to Camunda as IDs and routing fields, with rule inputs and type defaults")
  void handsRoutesToCamunda() {
    triage.complete(ADMIN, task(), List.of(
        new RouteInput(insurance, "AUTO", "handler2", null),
        new RouteInput(expense, "MANUAL", "handler1", "PT2H")));

    var vars = completedVariables();
    assertThat(vars.get("triagedBy")).isEqualTo("admin1");
    var auto = routeFor(vars, insurance);
    assertThat(auto.get("mode")).isEqualTo("AUTO");
    assertThat(auto.get("assignee")).as("AUTO drops the assignee").isNull();
    assertThat(auto.get("slaDuration")).as("type default").isEqualTo("PT8H");
    assertThat(auto.get("dmnDecisionId")).isEqualTo("auto-verify-insurance");
    assertThat((Map<String, Object>) auto.get("ruleInputs"))
        .containsEntry("currency", "EUR")
        .containsEntry("daysSinceIncident", 10L)
        .containsKey("amount");
    assertThat(new BigDecimal(String.valueOf(((Map<?, ?>) auto.get("ruleInputs")).get("amount"))))
        .isEqualByComparingTo("800");
    var manual = routeFor(vars, expense);
    assertThat(manual.get("assignee")).isEqualTo("handler1");
    assertThat(manual.get("slaDuration")).isEqualTo("PT2H");
    assertThat(manual.get("dmnDecisionId")).isEqualTo("auto-verify-expense");
    assertThat(manual).containsOnlyKeys("claimId", "mode", "assignee", "slaDuration", "dmnDecisionId", "ruleInputs");
  }

  @Test
  @DisplayName("R-5.1: an unknown claim type is routed with the GENERIC rules and SLA")
  void unknownTypeUsesGenericRules() {
    triage.complete(ADMIN, task(), List.of(new RouteInput(pet, "AUTO", null, null)));

    var route = routeFor(completedVariables(), pet);
    assertThat(route.get("dmnDecisionId")).isEqualTo("auto-verify-generic");
    assertThat(route.get("slaDuration")).isEqualTo("PT4H");
  }

  @Test
  @DisplayName("R-3, O-1: routed claims are ROUTED with an audit event; the request moves to IN_VERIFICATION, audited")
  void recordsRouting() {
    triage.complete(ADMIN, task(), List.of(
        new RouteInput(insurance, "AUTO", null, null),
        new RouteInput(expense, "MANUAL", "handler1", null)));

    var routedManual = claims.findById(expense).orElseThrow();
    assertThat(routedManual.getStatus()).isEqualTo(ClaimStatus.ROUTED);
    assertThat(routedManual.getRoutingMode()).isEqualTo("MANUAL");
    assertThat(routedManual.getAssignee()).isEqualTo("handler1");
    assertThat(routedManual.getAssignedBy()).isEqualTo("admin1");
    assertThat(claims.findById(insurance).orElseThrow().getRoutingMode()).isEqualTo("AUTO");
    assertThat(jdbc.queryForList(
            "select type || ':' || actor from claim_event where claim_id in (?, ?) order by claim_id",
            String.class, insurance, expense))
        .containsExactly("ROUTED:admin1", "ROUTED:admin1");

    var request = requests.findByReferenceNo(REF).orElseThrow();
    assertThat(request.getStatus()).isEqualTo(RequestStatus.IN_VERIFICATION);
    assertThat(request.getTriagedBy()).isEqualTo("admin1");
    assertThat(jdbc.queryForList("select from_status || '>' || to_status || ':' || actor from request_event",
            String.class))
        .containsExactly("TRIAGE>IN_VERIFICATION:admin1");
  }

  @Test
  @DisplayName("R-3, O-1: claims left unrouted are cancelled, with an audit event")
  void unroutedClaimsCancelled() {
    triage.complete(ADMIN, task(), List.of(new RouteInput(insurance, "AUTO", null, null)));

    assertThat(claims.findById(expense).orElseThrow().getStatus()).isEqualTo(ClaimStatus.CANCELLED);
    assertThat(claims.findById(pet).orElseThrow().getStatus()).isEqualTo(ClaimStatus.CANCELLED);
    assertThat(jdbc.queryForObject(
            "select count(*) from claim_event where type = 'CANCELLED' and payload->>'reason' = 'NOT_ROUTED'",
            Integer.class))
        .isEqualTo(2);
  }

  @Test
  @DisplayName("R-3.2: no routes completes triage with empty claimRoutes and leaves the rejection to the process")
  void emptyRoutesLeaveRejectionToProcess() {
    triage.complete(ADMIN, task(), List.of());

    assertThat((List<?>) completedVariables().get("claimRoutes")).isEmpty();
    assertThat(requests.findByReferenceNo(REF).orElseThrow().getStatus()).isEqualTo(RequestStatus.TRIAGE);
  }

  @Test
  @DisplayName("R-3: a claim from another request is rejected with 400")
  void foreignClaimRejected() {
    long other = requests.save(new ClaimRequest(REF + "X", Channel.UPLOAD, "admin1", null, null)).getId();
    long foreign = claims.save(new Claim(other, "CN-9", "GENERIC", "Ann", "CN-9", BigDecimal.TEN, "EUR", null,
        null, Map.of())).getId();

    assertRejected(List.of(new RouteInput(foreign, "AUTO", null, null)), "not part of request");
  }

  @Test
  @DisplayName("R-3: one route per claim")
  void duplicateRouteRejected() {
    assertRejected(List.of(new RouteInput(insurance, "AUTO", null, null),
        new RouteInput(insurance, "MANUAL", "handler1", null)), "more than once");
  }

  @Test
  @DisplayName("R-3: a MANUAL route needs an assignee")
  void manualNeedsAssignee() {
    assertRejected(List.of(new RouteInput(insurance, "MANUAL", " ", null)), "assignee");
  }

  @Test
  @DisplayName("R-3.1: only active handlers or admins can be assigned")
  void assigneeMustBeActiveUser() {
    jdbc.update("update app_user set active = false where username = 'handler2'");

    assertRejected(List.of(new RouteInput(insurance, "MANUAL", "handler2", null)), "handler2");
    assertRejected(List.of(new RouteInput(insurance, "MANUAL", "nobody", null)), "nobody");
  }

  @Test
  @DisplayName("R-3: mode must be AUTO or MANUAL, and the SLA a positive ISO-8601 duration")
  void modeAndSlaValidated() {
    assertRejected(List.of(new RouteInput(insurance, "LATER", null, null)), "mode");
    assertRejected(List.of(new RouteInput(insurance, "AUTO", null, "tomorrow")), "SLA");
    assertRejected(List.of(new RouteInput(insurance, "AUTO", null, "-PT1H")), "SLA");
  }

  @Test
  @DisplayName("R-3: triage can only be completed while the request is in TRIAGE (409)")
  void requestMustBeInTriage() {
    jdbc.update("update claim_request set status = 'CANCELLED' where id = ?", requestId);

    assertThatThrownBy(() -> triage.complete(ADMIN, task(), List.of()))
        .isInstanceOf(TaskConflictException.class);
  }

  @Test
  @DisplayName("DEC-8: if Camunda refuses the completion, nothing is saved")
  void engineFailureRollsBack() {
    doThrow(new EngineUnavailableException("down", null)).when(engine).complete(anyLong(), anyMap());

    assertThatThrownBy(() -> triage.complete(ADMIN, task(),
        List.of(new RouteInput(insurance, "AUTO", null, null))))
        .isInstanceOf(EngineUnavailableException.class);

    assertThat(claims.findById(insurance).orElseThrow().getStatus()).isEqualTo(ClaimStatus.RECEIVED);
    assertThat(requests.findByReferenceNo(REF).orElseThrow().getStatus()).isEqualTo(RequestStatus.TRIAGE);
    assertThat(jdbc.queryForObject("select count(*) from claim_event", Integer.class)).isZero();
    assertThat(jdbc.queryForObject("select count(*) from request_event", Integer.class)).isZero();
  }
}
