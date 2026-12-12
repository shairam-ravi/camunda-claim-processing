package com.claimprocessing.workers;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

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
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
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

/**
 * record-decision and revert-decision (R-5.3, R-3.3, O-1, O-2) against real Postgres. Not wrapped
 * in a test transaction, so the service's own commit / rollback is what is tested.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Import({TestcontainersConfiguration.class, DecisionService.class, ClaimEvents.class, RequestStatusService.class})
class DecisionServiceTest {

  static final String REF = "REQ-20261212-TEST01";

  @Autowired DecisionService decisions;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;

  JdbcTemplate jdbc;
  long claimId;
  long otherClaimId;

  @BeforeEach
  void seed() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    long requestId = requests.save(new ClaimRequest(REF, Channel.UPLOAD, "admin1", null, null)).getId();
    // Fixture state set directly, so request_event only holds what the code under test wrote.
    jdbc.update("update claim_request set status = 'IN_VERIFICATION' where id = ?", requestId);
    claimId = claims.save(claim(requestId, "CN-1")).getId();
    otherClaimId = claims.save(claim(requestId, "CN-2")).getId();
  }

  private static Claim claim(long requestId, String number) {
    return new Claim(requestId, number, "GENERIC", "Ann", "CUST-1", new BigDecimal("100.00"), "EUR",
        null, null, Map.of());
  }

  private static VerificationResult approved(long claimId) {
    return new VerificationResult(String.valueOf(claimId), "APPROVED", "within limits", "handler1");
  }

  private int events(long claimId, String type) {
    return jdbc.queryForObject(
        "select count(*) from claim_event where claim_id = ? and type = ?", Integer.class, claimId, type);
  }

  @Test
  @DisplayName("R-5.3, O-1: record-decision stores the decision and audits DECISION_RECORDED")
  void recordsDecision() {
    decisions.record(101L, REF, approved(claimId));

    var claim = claims.findById(claimId).orElseThrow();
    assertThat(claim.getStatus()).isEqualTo(ClaimStatus.DECIDED);
    assertThat(claim.getDecision()).isEqualTo("APPROVED");
    assertThat(claim.getDecisionReason()).isEqualTo("within limits");
    assertThat(claim.getDecidedBy()).isEqualTo("handler1");
    assertThat(claim.getDecidedAt()).isNotNull();
    assertThat(jdbc.queryForObject(
            "select actor from claim_event where claim_id = ? and type = 'DECISION_RECORDED' and job_key = 101",
            String.class, claimId))
        .isEqualTo("handler1");
    assertThat(requests.findByReferenceNo(REF).orElseThrow().getStatus())
        .isEqualTo(RequestStatus.AWAITING_APPROVAL);
  }

  @Test
  @DisplayName("O-1: the move to AWAITING_APPROVAL is audited once, by the first recorded decision")
  void awaitingApprovalAuditedOnce() {
    decisions.record(101L, REF, approved(claimId));
    decisions.record(102L, REF, approved(otherClaimId));

    assertThat(jdbc.queryForList(
            "select from_status || '>' || to_status || ':' || actor || ':' || job_key from request_event",
            String.class))
        .containsExactly("IN_VERIFICATION>AWAITING_APPROVAL:system:101");
  }

  @Test
  @DisplayName("O-1: parallel record-decision jobs (multi-instance) audit the status change exactly once")
  void parallelRecordsAuditOnce() throws Exception {
    var start = new CountDownLatch(1);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var a = pool.submit(() -> { start.await(); decisions.record(101L, REF, approved(claimId)); return null; });
      var b = pool.submit(() -> { start.await(); decisions.record(102L, REF, approved(otherClaimId)); return null; });
      start.countDown();
      a.get(30, TimeUnit.SECONDS);
      b.get(30, TimeUnit.SECONDS);
    }

    assertThat(jdbc.queryForObject("select count(*) from request_event", Integer.class)).isEqualTo(1);
    assertThat(events(claimId, "DECISION_RECORDED") + events(otherClaimId, "DECISION_RECORDED")).isEqualTo(2);
  }

  @Test
  @DisplayName("O-2: record-decision repeated with the same job key has no second effect")
  void recordIsIdempotent() {
    decisions.record(101L, REF, approved(claimId));
    var first = claims.findById(claimId).orElseThrow().getDecidedAt();

    decisions.record(101L, REF, new VerificationResult(String.valueOf(claimId), "REJECTED", "changed", "x"));

    var claim = claims.findById(claimId).orElseThrow();
    assertThat(claim.getDecision()).isEqualTo("APPROVED");
    assertThat(claim.getDecidedAt()).isEqualTo(first);
    assertThat(events(claimId, "DECISION_RECORDED")).isEqualTo(1);
  }

  @Test
  @DisplayName("DEC-12: an unknown requestId is a no-op, not an incident")
  void unknownRequestIsNoOp() {
    decisions.record(101L, "REQ-UNKNOWN", approved(claimId));

    assertThat(claims.findById(claimId).orElseThrow().getStatus()).isEqualTo(ClaimStatus.RECEIVED);
    assertThat(events(claimId, "DECISION_RECORDED")).isZero();
  }

  @Test
  @DisplayName("O-2: a claim outside the request is a technical failure: throws, nothing is written")
  void claimOfAnotherRequestThrows() {
    var other = new ClaimRequest("REQ-20261212-OTHER1", Channel.UPLOAD, "admin1", null, null);
    long foreignClaim = claims.save(claim(requests.save(other).getId(), "CN-9")).getId();

    assertThatThrownBy(() -> decisions.record(101L, REF, approved(foreignClaim)))
        .isInstanceOf(IllegalStateException.class);

    assertThat(events(foreignClaim, "DECISION_RECORDED")).isZero();
    assertThat(claims.findById(foreignClaim).orElseThrow().getDecision()).isNull();
  }

  @Test
  @DisplayName("R-5.2: a decision other than APPROVED/REJECTED is rejected by the worker")
  void invalidDecisionThrows() {
    var bad = new VerificationResult(String.valueOf(claimId), "MAYBE", "?", "handler1");

    assertThatThrownBy(() -> decisions.record(101L, REF, bad)).isInstanceOf(IllegalArgumentException.class);

    assertThat(events(claimId, "DECISION_RECORDED")).isZero();
  }

  @Test
  @DisplayName("R-3.3, O-1: revert-decision restores the pre-decision state and audits DECISION_REVERTED")
  void revertRestoresPreDecisionState() {
    decisions.record(101L, REF, approved(claimId));
    decisions.record(102L, REF, approved(otherClaimId));

    decisions.revert(201L, REF, approved(claimId));

    var reverted = claims.findById(claimId).orElseThrow();
    assertThat(reverted.getStatus()).isEqualTo(ClaimStatus.RECEIVED);
    assertThat(reverted.getDecision()).isNull();
    assertThat(reverted.getDecisionReason()).isNull();
    assertThat(reverted.getDecidedBy()).isNull();
    assertThat(reverted.getDecidedAt()).isNull();
    assertThat(jdbc.queryForObject(
            "select payload->>'revertedDecision' from claim_event where claim_id = ? and type = 'DECISION_REVERTED'",
            String.class, claimId))
        .isEqualTo("APPROVED");
    assertThat(claims.findById(otherClaimId).orElseThrow().getStatus())
        .as("only the claim of this handler instance is reverted")
        .isEqualTo(ClaimStatus.DECIDED);
  }

  @Test
  @DisplayName("O-2: revert-decision repeated with the same job key is a no-op")
  void revertIsIdempotent() {
    decisions.record(101L, REF, approved(claimId));
    decisions.revert(201L, REF, approved(claimId));

    decisions.revert(201L, REF, approved(claimId));

    assertThat(events(claimId, "DECISION_REVERTED")).isEqualTo(1);
    assertThat(claims.findById(claimId).orElseThrow().getStatus()).isEqualTo(ClaimStatus.RECEIVED);
  }

  @Test
  @DisplayName("R-3.3: reverting a claim with no recorded decision changes and audits nothing")
  void revertWithoutRecordedDecisionIsNoOp() {
    decisions.revert(201L, REF, approved(claimId));

    assertThat(events(claimId, "DECISION_REVERTED")).isZero();
    assertThat(claims.findById(claimId).orElseThrow().getStatus()).isEqualTo(ClaimStatus.RECEIVED);
  }
}
