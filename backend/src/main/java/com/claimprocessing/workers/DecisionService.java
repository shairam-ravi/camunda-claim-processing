package com.claimprocessing.workers;

import static com.claimprocessing.workers.ClaimEvents.DECISION_RECORDED;
import static com.claimprocessing.workers.ClaimEvents.DECISION_REVERTED;

import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.ClaimStatus;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.claims.RequestStatusService;
import java.time.Instant;
import java.util.EnumSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Records a verification decision (job {@code record-decision}, R-5.3) and undoes it again
 * (compensation job {@code revert-decision}, R-3.3). Both are idempotent on the job key (O-2):
 * the audit row is the marker, written first, and the change is made in the same transaction.
 */
@Service
public class DecisionService {

  private static final Logger log = LoggerFactory.getLogger(DecisionService.class);
  private static final Set<String> DECISIONS = Set.of("APPROVED", "REJECTED");

  private final ClaimRequestRepository requests;
  private final ClaimRepository claims;
  private final ClaimEvents events;
  private final RequestStatusService statuses;

  public DecisionService(ClaimRequestRepository requests, ClaimRepository claims, ClaimEvents events,
      RequestStatusService statuses) {
    this.requests = requests;
    this.claims = claims;
    this.events = events;
    this.statuses = statuses;
  }

  @Transactional
  public void record(long jobKey, String requestId, VerificationResult result) {
    if (!DECISIONS.contains(result.decision())) {
      throw new IllegalArgumentException("Claim " + result.claimId() + ": invalid decision " + result.decision());
    }
    Optional<Claim> found = claimOf(requestId, result);
    if (found.isEmpty()) {
      return;
    }
    Claim claim = found.get();

    // The payload keeps the state before the decision, so revert-decision can restore it exactly.
    var payload = new LinkedHashMap<String, String>();
    payload.put("decision", result.decision());
    payload.put("reason", result.reason());
    payload.put("previousStatus", claim.getStatus().name());
    payload.put("previousDecision", claim.getDecision());
    payload.put("previousReason", claim.getDecisionReason());
    payload.put("previousDecidedBy", claim.getDecidedBy());
    payload.put("previousDecidedAt", claim.getDecidedAt() == null ? null : claim.getDecidedAt().toString());
    String actor = result.decidedBy() == null ? "system" : result.decidedBy();
    if (!events.appendOnce(claim.getId(), DECISION_RECORDED, actor, jobKey, payload)) {
      log.info("record-decision job {} for claim {} already done; no-op", jobKey, claim.getId());
      return;
    }

    claim.recordDecision(result.decision(), result.reason(), result.decidedBy(), Instant.now());
    // Record decision only starts once every verification child has finished. Parallel instances
    // race here; exactly one makes (and audits) the change.
    statuses.changeIfIn(requestId, EnumSet.of(RequestStatus.TRIAGE, RequestStatus.IN_VERIFICATION),
        RequestStatus.AWAITING_APPROVAL, RequestStatusService.SYSTEM, jobKey);
    log.info("Request {} claim {}: {} by {} recorded", requestId, claim.getId(), result.decision(), actor);
  }

  @Transactional
  public void revert(long jobKey, String requestId, VerificationResult result) {
    Optional<Claim> found = claimOf(requestId, result);
    if (found.isEmpty()) {
      return;
    }
    Claim claim = found.get();
    Optional<Map<String, String>> recorded = events.latestPayload(claim.getId(), DECISION_RECORDED);
    if (claim.getStatus() != ClaimStatus.DECIDED || recorded.isEmpty()) {
      log.info("revert-decision job {}: claim {} has no recorded decision; nothing to revert", jobKey, claim.getId());
      return;
    }

    var payload = new LinkedHashMap<String, String>();
    payload.put("revertedDecision", claim.getDecision());
    payload.put("revertedReason", claim.getDecisionReason());
    payload.put("revertedDecidedBy", claim.getDecidedBy());
    if (!events.appendOnce(claim.getId(), DECISION_REVERTED, "system", jobKey, payload)) {
      log.info("revert-decision job {} for claim {} already done; no-op", jobKey, claim.getId());
      return;
    }

    Map<String, String> before = recorded.get();
    String decidedAt = before.get("previousDecidedAt");
    claim.restoreDecisionState(
        ClaimStatus.valueOf(before.get("previousStatus")),
        before.get("previousDecision"),
        before.get("previousReason"),
        before.get("previousDecidedBy"),
        decidedAt == null ? null : Instant.parse(decidedAt));
    log.info("Request {} claim {}: decision reverted", requestId, claim.getId());
  }

  /**
   * The claim named by the result, which must belong to the request. An unknown request is a
   * no-op (DEC-12: the process may outlive a request whose commit failed). A claim outside the
   * request is inconsistent data: throw, so the job becomes an incident (O-2).
   */
  private Optional<Claim> claimOf(String requestId, VerificationResult result) {
    Optional<ClaimRequest> request = requests.findByReferenceNo(requestId);
    if (request.isEmpty()) {
      log.warn("Unknown request {}; job is a no-op (DEC-12)", requestId);
      return Optional.empty();
    }
    long claimId = Long.parseLong(result.claimId());
    Claim claim = claims.findById(claimId)
        .filter(c -> c.getRequestId().equals(request.get().getId()))
        .orElseThrow(() -> new IllegalStateException("Claim " + claimId + " is not part of request " + requestId));
    return Optional.of(claim);
  }
}
