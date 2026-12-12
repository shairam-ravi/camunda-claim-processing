package com.claimprocessing.workers;

import static org.assertj.core.api.Assertions.assertThat;

import com.claimprocessing.TestcontainersConfiguration;
import com.claimprocessing.claims.Channel;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.ClaimStatus;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.claims.RequestStatusService;
import java.math.BigDecimal;
import java.util.Map;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** finalize-request, mark-request-rejected, mark-request-cancelled (R-5.3, R-3.2, R-3.3, O-2). */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Import({TestcontainersConfiguration.class, RequestLifecycleService.class, DecisionService.class, ClaimEvents.class,
    RequestStatusService.class})
class RequestLifecycleServiceTest {

  static final String REF = "REQ-20261212-LIFE01";

  @Autowired RequestLifecycleService lifecycle;
  @Autowired DecisionService decisions;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;

  JdbcTemplate jdbc;
  long[] claimIds;

  @BeforeEach
  void seed() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    long requestId = requests.save(new ClaimRequest(REF, Channel.UPLOAD, "admin1", null, null)).getId();
    // Fixture state set directly, so request_event only holds what the code under test wrote.
    jdbc.update("update claim_request set status = 'TRIAGE' where id = ?", requestId);
    claimIds = new long[3];
    for (int i = 0; i < 3; i++) {
      claimIds[i] = claims.save(new Claim(requestId, "CN-" + i, "GENERIC", "Ann", "CUST-" + i,
          new BigDecimal("10.00"), "EUR", null, null, Map.of())).getId();
    }
  }

  private void decide(int index, String decision) {
    decisions.record(100L + index, REF,
        new VerificationResult(String.valueOf(claimIds[index]), decision, "r", "handler1"));
  }

  private ClaimRequest request() {
    return requests.findByReferenceNo(REF).orElseThrow();
  }

  private int events(String type) {
    return jdbc.queryForObject("select count(*) from claim_event where type = ?", Integer.class, type);
  }

  /** O-1: request status changes, as "from>to:actor:jobKey", oldest first. */
  private java.util.List<String> statusEvents() {
    return jdbc.queryForList(
        "select from_status || '>' || to_status || ':' || actor || ':' || job_key from request_event order by id",
        String.class);
  }

  @Test
  @DisplayName("O-1: finalize, reject and cancel each audit the request status change with the job key")
  void statusChangesAudited() {
    decide(0, "APPROVED"); // TRIAGE > AWAITING_APPROVAL
    lifecycle.finalizeRequest(300L, REF);
    lifecycle.finalizeRequest(300L, REF); // repeat: no second row

    assertThat(statusEvents())
        .containsExactly("TRIAGE>AWAITING_APPROVAL:system:100", "AWAITING_APPROVAL>COMPLETED:system:300");
  }

  @Test
  @DisplayName("O-1: mark-request-rejected and mark-request-cancelled audit their status change once")
  void rejectAndCancelAudited() {
    lifecycle.markRejected(400L, REF);
    lifecycle.markRejected(400L, REF);
    assertThat(statusEvents()).containsExactly("TRIAGE>REJECTED:system:400");

    jdbc.update("delete from request_event");
    jdbc.update("update claim_request set status = 'AWAITING_APPROVAL' where reference_no = ?", REF);
    lifecycle.markCancelled(500L, REF);
    lifecycle.markCancelled(500L, REF);
    assertThat(statusEvents()).containsExactly("AWAITING_APPROVAL>CANCELLED:system:500");
  }

  @Test
  @DisplayName("R-5.3: finalize-request completes the request with approved and rejected counts")
  void finalizeCompletesWithCounts() {
    decide(0, "APPROVED");
    decide(1, "APPROVED");
    decide(2, "REJECTED");

    lifecycle.finalizeRequest(300L, REF);

    assertThat(request().getStatus()).isEqualTo(RequestStatus.COMPLETED);
    assertThat(request().getApprovedCount()).isEqualTo(2);
    assertThat(request().getRejectedCount()).isEqualTo(1);
  }

  @Test
  @DisplayName("O-2: finalize-request on an already completed request is a no-op")
  void finalizeIsIdempotent() {
    decide(0, "APPROVED");
    lifecycle.finalizeRequest(300L, REF);
    var completedAt = request().getUpdatedAt();
    decide(1, "REJECTED"); // would change the counts if finalize ran again

    lifecycle.finalizeRequest(300L, REF);

    assertThat(request().getRejectedCount()).isZero();
    assertThat(request().getUpdatedAt()).isEqualTo(completedAt);
  }

  @Test
  @DisplayName("R-3.2: mark-request-rejected rejects the request and cancels its claims, audited")
  void markRejected() {
    lifecycle.markRejected(400L, REF);

    assertThat(request().getStatus()).isEqualTo(RequestStatus.REJECTED);
    assertThat(claims.findByRequestIdOrderById(request().getId()))
        .extracting(Claim::getStatus)
        .containsOnly(ClaimStatus.CANCELLED);
    assertThat(events("CANCELLED")).isEqualTo(3);
  }

  @Test
  @DisplayName("R-3.3: mark-request-cancelled cancels the request and every claim, audited")
  void markCancelled() {
    lifecycle.markCancelled(500L, REF);

    assertThat(request().getStatus()).isEqualTo(RequestStatus.CANCELLED);
    assertThat(claims.findByRequestIdOrderById(request().getId()))
        .extracting(Claim::getStatus)
        .containsOnly(ClaimStatus.CANCELLED);
    assertThat(events("CANCELLED")).isEqualTo(3);
  }

  @Test
  @DisplayName("O-2: mark-request-cancelled repeated is a no-op (one audit row per claim)")
  void markCancelledIsIdempotent() {
    lifecycle.markCancelled(500L, REF);
    lifecycle.markCancelled(500L, REF);

    assertThat(events("CANCELLED")).isEqualTo(3);
  }

  @Test
  @DisplayName("DEC-12: status workers treat an unknown requestId as a no-op")
  void unknownRequestIsNoOp() {
    lifecycle.finalizeRequest(1L, "REQ-UNKNOWN");
    lifecycle.markRejected(2L, "REQ-UNKNOWN");
    lifecycle.markCancelled(3L, "REQ-UNKNOWN");

    assertThat(request().getStatus()).isEqualTo(RequestStatus.TRIAGE);
    assertThat(events("CANCELLED")).isZero();
  }
}
