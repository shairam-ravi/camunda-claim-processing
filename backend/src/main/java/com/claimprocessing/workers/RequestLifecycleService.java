package com.claimprocessing.workers;

import static com.claimprocessing.workers.ClaimEvents.CANCELLED;

import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.ClaimStatus;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.claims.RequestStatusService;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * End states of a request: {@code finalize-request} (R-5.3), {@code mark-request-rejected}
 * (R-3.2) and {@code mark-request-cancelled} (R-3.3). Idempotent because a request already in
 * the target status is left alone; each claim cancellation is also audited once per job (O-1, O-2).
 */
@Service
public class RequestLifecycleService {

  private static final Logger log = LoggerFactory.getLogger(RequestLifecycleService.class);

  private final ClaimRequestRepository requests;
  private final ClaimRepository claims;
  private final ClaimEvents events;
  private final RequestStatusService statuses;

  public RequestLifecycleService(ClaimRequestRepository requests, ClaimRepository claims, ClaimEvents events,
      RequestStatusService statuses) {
    this.requests = requests;
    this.claims = claims;
    this.events = events;
    this.statuses = statuses;
  }

  @Transactional
  public void finalizeRequest(long jobKey, String requestId) {
    Optional<ClaimRequest> found = pending(requestId, RequestStatus.COMPLETED, jobKey);
    if (found.isEmpty()) {
      return;
    }
    ClaimRequest request = found.get();
    int approved = 0;
    int rejected = 0;
    for (Claim claim : claims.findByRequestIdOrderById(request.getId())) {
      if (claim.getStatus() == ClaimStatus.DECIDED && "APPROVED".equals(claim.getDecision())) {
        approved++;
      } else if (claim.getStatus() == ClaimStatus.DECIDED && "REJECTED".equals(claim.getDecision())) {
        rejected++;
      }
    }
    request.setCounts(approved, rejected);
    statuses.change(request, RequestStatus.COMPLETED, RequestStatusService.SYSTEM, jobKey);
    log.info("Request {} completed: {} approved, {} rejected", requestId, approved, rejected);
  }

  @Transactional
  public void markRejected(long jobKey, String requestId) {
    pending(requestId, RequestStatus.REJECTED, jobKey).ifPresent(request -> {
      cancelClaims(request, jobKey, "REQUEST_REJECTED");
      statuses.change(request, RequestStatus.REJECTED, RequestStatusService.SYSTEM, jobKey);
      log.info("Request {} rejected: no claims routed", requestId);
    });
  }

  @Transactional
  public void markCancelled(long jobKey, String requestId) {
    pending(requestId, RequestStatus.CANCELLED, jobKey).ifPresent(request -> {
      cancelClaims(request, jobKey, "REQUEST_CANCELLED");
      statuses.change(request, RequestStatus.CANCELLED, RequestStatusService.SYSTEM, jobKey);
      log.info("Request {} cancelled", requestId);
    });
  }

  /** The request, unless it is unknown (DEC-12) or already in the target status (repeat job). */
  private Optional<ClaimRequest> pending(String requestId, RequestStatus target, long jobKey) {
    Optional<ClaimRequest> request = requests.findByReferenceNo(requestId);
    if (request.isEmpty()) {
      log.warn("Unknown request {}; job {} is a no-op (DEC-12)", requestId, jobKey);
      return Optional.empty();
    }
    if (request.get().getStatus() == target) {
      log.info("Request {} already {}; job {} is a no-op", requestId, target, jobKey);
      return Optional.empty();
    }
    return request;
  }

  private void cancelClaims(ClaimRequest request, long jobKey, String reason) {
    for (Claim claim : claims.findByRequestIdOrderById(request.getId())) {
      if (claim.getStatus() != ClaimStatus.CANCELLED
          && events.appendOnce(claim.getId(), CANCELLED, "system", jobKey, Map.of("reason", reason))) {
        claim.cancel();
      }
    }
  }
}
