package com.claimprocessing.tasks;

import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.ClaimStatus;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.claims.RequestStatusService;
import com.claimprocessing.tasks.TaskForms.RouteInput;
import com.claimprocessing.workers.ClaimEvents;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Completes "Triage claims" (R-3): validates the admin's routes, records them in Postgres, then
 * completes the task in Camunda with {@code claimRoutes} and {@code triagedBy}, all in one
 * transaction. If Camunda refuses, nothing is saved (as for intake, DEC-8).
 *
 * <p>Each route carries IDs and routing fields only, plus the rule inputs the DMN needs (D-4).
 * Claims left unrouted are cancelled. No routes at all is allowed: the process then rejects the
 * request (R-3.2).
 */
@Service
public class TriageService {

  static final String GENERIC_TYPE = "GENERIC";
  private static final Set<String> MODES = Set.of("AUTO", "MANUAL");

  private record TypeDef(String defaultSla, String dmnDecisionId) {}

  private final ClaimRequestRepository requests;
  private final ClaimRepository claims;
  private final ClaimEvents events;
  private final RequestStatusService statuses;
  private final AppUsers users;
  private final TaskEngine engine;
  private final JdbcTemplate jdbc;

  public TriageService(ClaimRequestRepository requests, ClaimRepository claims, ClaimEvents events,
      RequestStatusService statuses, AppUsers users, TaskEngine engine, DataSource dataSource) {
    this.requests = requests;
    this.claims = claims;
    this.events = events;
    this.statuses = statuses;
    this.users = users;
    this.engine = engine;
    this.jdbc = new JdbcTemplate(dataSource);
  }

  @Transactional
  public void complete(CurrentUser admin, EngineTask task, List<RouteInput> routes) {
    ClaimRequest request = requests.findByReferenceNo(task.requestId())
        .orElseThrow(() -> new TaskConflictException("Request " + task.requestId() + " of task " + task.key()
            + " does not exist"));
    if (request.getStatus() != RequestStatus.TRIAGE) {
      throw new TaskConflictException("Request " + request.getReferenceNo() + " is " + request.getStatus()
          + ", not in triage");
    }
    List<RouteInput> given = routes == null ? List.of() : routes;
    Map<Long, Claim> open = new LinkedHashMap<>();
    claims.findByRequestIdOrderById(request.getId()).stream()
        .filter(c -> c.getStatus() == ClaimStatus.RECEIVED)
        .forEach(c -> open.put(c.getId(), c));
    Map<String, TypeDef> types = claimTypes();

    // Validate everything before changing anything.
    List<Map<String, Object>> claimRoutes = new ArrayList<>();
    Set<Long> routed = new HashSet<>();
    for (RouteInput route : given) {
      claimRoutes.add(validate(route, open, routed, types));
    }

    for (Map<String, Object> route : claimRoutes) {
      Claim claim = open.get((Long) route.get("claimId"));
      String mode = (String) route.get("mode");
      String assignee = (String) route.get("assignee");
      claim.route(mode, assignee, admin.username());
      var payload = new LinkedHashMap<String, String>();
      payload.put("mode", mode);
      payload.put("assignee", assignee);
      payload.put("slaDuration", (String) route.get("slaDuration"));
      events.appendOnce(claim.getId(), ClaimEvents.ROUTED, admin.username(), task.key(), payload);
    }
    for (Claim unrouted : open.values()) {
      if (!routed.contains(unrouted.getId())) {
        unrouted.cancel();
        events.appendOnce(unrouted.getId(), ClaimEvents.CANCELLED, admin.username(), task.key(),
            Map.of("reason", "NOT_ROUTED"));
      }
    }
    request.setTriagedBy(admin.username());
    if (!claimRoutes.isEmpty()) {
      statuses.change(request, RequestStatus.IN_VERIFICATION, admin.username(), null);
    }
    claims.flush(); // write our changes before Camunda moves on

    Map<String, Object> variables = new HashMap<>();
    variables.put("claimRoutes", claimRoutes);
    variables.put("triagedBy", admin.username());
    engine.complete(task.key(), variables);
  }

  private Map<String, Object> validate(RouteInput route, Map<Long, Claim> open, Set<Long> routed,
      Map<String, TypeDef> types) {
    Long claimId = route.claimId();
    if (claimId == null) {
      throw new InvalidTaskInputException("Every route needs a claimId");
    }
    Claim claim = open.get(claimId);
    if (claim == null) {
      throw new InvalidTaskInputException("Claim " + claimId + " is not part of request, or is no longer open");
    }
    if (!routed.add(claimId)) {
      throw new InvalidTaskInputException("Claim " + claimId + " is routed more than once");
    }
    String mode = route.mode() == null ? "" : route.mode().trim().toUpperCase();
    if (!MODES.contains(mode)) {
      throw new InvalidTaskInputException("Claim " + claimId + ": mode must be AUTO or MANUAL");
    }
    String assignee = null;
    if ("MANUAL".equals(mode)) {
      assignee = route.assignee() == null ? "" : route.assignee().trim();
      if (assignee.isEmpty()) {
        throw new InvalidTaskInputException("Claim " + claimId + ": a MANUAL route needs an assignee");
      }
      if (!users.isAssignable(assignee)) {
        throw new InvalidTaskInputException("Claim " + claimId + ": " + assignee
            + " is not an active handler or admin");
      }
    }
    TypeDef type = types.getOrDefault(claim.getClaimType(), types.get(GENERIC_TYPE));
    String sla = route.slaDuration() == null || route.slaDuration().isBlank()
        ? type.defaultSla()
        : route.slaDuration().trim();
    requirePositiveDuration(claimId, sla);

    Map<String, Object> ruleInputs = new HashMap<>();
    ruleInputs.put("amount", claim.getAmount());
    ruleInputs.put("currency", claim.getCurrency());
    ruleInputs.put("daysSinceIncident", claim.getIncidentDate() == null
        ? null
        : ChronoUnit.DAYS.between(claim.getIncidentDate(), LocalDate.now()));

    Map<String, Object> out = new LinkedHashMap<>();
    out.put("claimId", claimId);
    out.put("mode", mode);
    out.put("assignee", assignee);
    out.put("slaDuration", sla);
    out.put("dmnDecisionId", type.dmnDecisionId());
    out.put("ruleInputs", ruleInputs);
    return out;
  }

  private static void requirePositiveDuration(long claimId, String sla) {
    try {
      Duration d = Duration.parse(sla);
      if (d.isNegative() || d.isZero()) {
        throw new InvalidTaskInputException("Claim " + claimId + ": the SLA must be positive");
      }
    } catch (DateTimeParseException e) {
      throw new InvalidTaskInputException("Claim " + claimId + ": the SLA must be an ISO-8601 duration such as PT4H");
    }
  }

  private Map<String, TypeDef> claimTypes() {
    Map<String, TypeDef> types = new HashMap<>();
    jdbc.query("select code, default_sla, dmn_decision_id from claim_type_def",
        rs -> {
          types.put(rs.getString(1), new TypeDef(rs.getString(2), rs.getString(3)));
        });
    return types;
  }
}
