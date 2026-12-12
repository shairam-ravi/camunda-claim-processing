package com.claimprocessing.tasks;

import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.ForbiddenException;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.notifications.NotificationService;
import com.claimprocessing.tasks.TaskForms.ClaimView;
import com.claimprocessing.tasks.TaskForms.CompleteTask;
import com.claimprocessing.tasks.TaskForms.RequestView;
import com.claimprocessing.tasks.TaskForms.TaskDetail;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The tasks facade over Camunda's user tasks (R-2, R-3, R-5, R-6, DEC-7): task lists, task detail
 * with its request and claims, claim, reassign, complete, and cancelling a request (R-3.3).
 *
 * <p>Every assignment change goes through {@link #changeAssignee}, so an assignment audit can be
 * added in one place later (DEC-16).
 */
@Service
public class TaskService {

  private static final Set<String> DECISIONS = Set.of("APPROVED", "REJECTED");

  /** Admin steps: triage (R-3), manual review (R-5.1) and approving the outcome (R-5.3). */
  static final Set<String> ADMIN_STEPS = Set.of(EngineTask.TRIAGE, EngineTask.REVIEW, EngineTask.APPROVE_OUTCOME);
  private static final int MAX_REASON = 1000;
  private static final Set<RequestStatus> CLOSED =
      EnumSet.of(RequestStatus.COMPLETED, RequestStatus.REJECTED, RequestStatus.CANCELLED);

  private final TaskEngine engine;
  private final TriageService triage;
  private final AppUsers users;
  private final ClaimRequestRepository requests;
  private final ClaimRepository claims;
  private final JdbcTemplate jdbc;

  public TaskService(TaskEngine engine, TriageService triage, AppUsers users, ClaimRequestRepository requests,
      ClaimRepository claims, DataSource dataSource) {
    this.engine = engine;
    this.triage = triage;
    this.users = users;
    this.requests = requests;
    this.claims = claims;
    this.jdbc = new JdbcTemplate(dataSource);
  }

  // --- lists and detail (R-6) ---

  /** Tasks assigned to the user; for admins also the unassigned claims-admins group tasks. */
  public List<EngineTask> myTasks(CurrentUser user) {
    return engine.openTasks().stream()
        .filter(t -> t.isAssignedTo(user.username())
            || (user.isAdmin() && t.isUnassigned() && t.hasCandidateGroup(NotificationService.ADMIN_GROUP)))
        .sorted(Comparator.comparingLong(EngineTask::key))
        .toList();
  }

  /** R-6: every open task, for admins only. */
  public List<EngineTask> allTasks(CurrentUser user) {
    user.requireAdmin();
    return engine.openTasks().stream().sorted(Comparator.comparingLong(EngineTask::key)).toList();
  }

  public TaskDetail detail(CurrentUser user, long key) {
    EngineTask task = openTask(key);
    if (!user.isAdmin() && !task.isAssignedTo(user.username())) {
      throw new ForbiddenException("Task " + key + " is not assigned to " + user.username());
    }
    ClaimRequest request = requests.findByReferenceNo(task.requestId())
        .orElseThrow(() -> new TaskNotFoundException("Request " + task.requestId() + " not found"));
    return new TaskDetail(task, requestView(request), claimViews(request.getId()));
  }

  // --- assignment (R-2, R-3, R-3.1) ---

  /** The user takes the task. Admins may take claims-admins group tasks. */
  @Transactional
  public void claim(CurrentUser user, long key) {
    EngineTask task = openTask(key);
    if (task.isAssignedTo(user.username())) {
      return;
    }
    if (!task.isUnassigned()) {
      throw new TaskConflictException("Task " + key + " is already assigned to " + task.assignee());
    }
    if (!(user.isAdmin() && task.hasCandidateGroup(NotificationService.ADMIN_GROUP))) {
      throw new ForbiddenException(user.username() + " cannot claim task " + key);
    }
    changeAssignee(user, task, user.username(), false);
  }

  /** R-3: an admin hands the task to another active handler or admin. */
  @Transactional
  public void assign(CurrentUser user, long key, String assignee) {
    user.requireAdmin();
    String target = assignee == null ? "" : assignee.trim();
    CurrentUser targetUser = users.find(target)
        .orElseThrow(() -> new InvalidTaskInputException("'" + target + "' is not an active handler or admin"));
    EngineTask task = openTask(key);
    if (ADMIN_STEPS.contains(task.elementId()) && !targetUser.isAdmin()) {
      throw new InvalidTaskInputException(task.name() + " can only be assigned to an admin");
    }
    if (task.isAssignedTo(target)) {
      return;
    }
    changeAssignee(user, task, target, true);
  }

  /**
   * The one place a task's assignee changes. The claim's assignee follows its verification task,
   * and the admin who made the change becomes the one told about an SLA breach (R-7).
   */
  private void changeAssignee(CurrentUser by, EngineTask task, String assignee, boolean allowOverride) {
    if (EngineTask.VERIFY.equals(task.elementId()) && task.claimId() != null) {
      claims.findById(Long.parseLong(task.claimId())).ifPresent(c -> {
        c.reassign(assignee, by.username());
        claims.flush();
      });
    }
    engine.assign(task.key(), assignee, allowOverride);
  }

  // --- completion (R-3, R-5.2, R-5.3) ---

  public void complete(CurrentUser user, long key, CompleteTask form) {
    EngineTask task = openTask(key);
    if (!task.isAssignedTo(user.username())) {
      throw new TaskConflictException("Task " + key + " is not assigned to " + user.username()
          + "; claim it first");
    }
    if (ADMIN_STEPS.contains(task.elementId())) {
      user.requireAdmin(); // also guards tasks assigned to a handler before this rule existed
    }
    CompleteTask body = form == null ? new CompleteTask(null, null, null) : form;
    switch (task.elementId()) {
      case EngineTask.TRIAGE -> triage.complete(user, task, body.routes());
      case EngineTask.VERIFY, EngineTask.REVIEW -> engine.complete(key, decision(user, body));
      case EngineTask.APPROVE_OUTCOME -> engine.complete(key, Map.of());
      default -> throw new InvalidTaskInputException("Task " + key + " (" + task.elementId()
          + ") can't be completed here");
    }
  }

  private static Map<String, Object> decision(CurrentUser user, CompleteTask body) {
    String decision = body.decision() == null ? "" : body.decision().trim().toUpperCase();
    if (!DECISIONS.contains(decision)) {
      throw new InvalidTaskInputException("The decision must be APPROVED or REJECTED");
    }
    String reason = body.reason() == null ? "" : body.reason().trim();
    if (reason.isEmpty() || reason.length() > MAX_REASON) {
      throw new InvalidTaskInputException("A reason of 1 to " + MAX_REASON + " characters is required");
    }
    return Map.of("decision", decision, "reason", reason, "decidedBy", user.username());
  }

  // --- cancel (R-3.3) ---

  /** Publishes the cancel message; the process then terminates or compensates, and marks it cancelled. */
  public void cancelRequest(CurrentUser user, String referenceNo) {
    user.requireAdmin();
    ClaimRequest request = requests.findByReferenceNo(referenceNo)
        .orElseThrow(() -> new TaskNotFoundException("Request " + referenceNo + " not found"));
    if (CLOSED.contains(request.getStatus())) {
      throw new TaskConflictException("Request " + referenceNo + " is already " + request.getStatus());
    }
    engine.publishCancel(referenceNo);
  }

  // --- helpers ---

  private EngineTask openTask(long key) {
    return engine.openTask(key).orElseThrow(() -> new TaskNotFoundException("No open task " + key));
  }

  private static RequestView requestView(ClaimRequest r) {
    return new RequestView(r.getReferenceNo(), r.getChannel().name(), r.getSender(), r.getSubject(),
        r.getStatus().name(), r.isNeedsReview(), r.getTriagedBy(), r.getApprovedCount(), r.getRejectedCount());
  }

  private List<ClaimView> claimViews(long requestId) {
    Map<String, String> defaultSla = new HashMap<>();
    jdbc.query("select code, default_sla from claim_type_def", rs -> {
      defaultSla.put(rs.getString(1), rs.getString(2));
    });
    return claims.findByRequestIdOrderById(requestId).stream()
        .map(c -> new ClaimView(c.getId(), c.getClaimNumber(), c.getClaimType(), c.getClaimantName(),
            c.getClaimantRef(), c.getAmount(), c.getCurrency(), c.getIncidentDate(), c.getDescription(),
            c.getStatus().name(), c.getDuplicateOf(), c.getRoutingMode(), c.getAssignee(), c.isSlaBreached(),
            c.getDecision(), c.getDecisionReason(), c.getDecidedBy(),
            defaultSla.getOrDefault(c.getClaimType(), defaultSla.get(TriageService.GENERIC_TYPE))))
        .toList();
  }
}
