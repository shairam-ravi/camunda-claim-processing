package com.claimprocessing.intake;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.claimprocessing.TestcontainersConfiguration;
import com.claimprocessing.claims.Channel;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.claims.RequestStatusService;
import java.nio.charset.StandardCharsets;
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
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * R-1, R-1.2, R-1.3, R-1.4 against real Postgres. Not wrapped in a test transaction, so the
 * service's own transaction (commit / rollback) is what is being tested.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Import({TestcontainersConfiguration.class, RequestIntakeService.class, CsvClaimParser.class, IntakeProperties.class,
    RequestStatusService.class})
@TestPropertySource(properties = {"claims.triage-sla=PT2M", "claims.outcome-sla=PT3M"})
class RequestIntakeServiceTest {

  @Autowired RequestIntakeService intake;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;
  @MockitoBean ProcessStarter processStarter;

  JdbcTemplate jdbc;

  static final String THREE_CLAIMS =
      """
      claim_number,claim_type,claimant_name,claimant_ref,amount,currency
      CN-1,INSURANCE,Ann,CUST-1,800,EUR
      CN-2,EXPENSE,Bo,CUST-2,45,EUR
      CN-3,GENERIC,Cy,CUST-3,5000,EUR
      """;

  @BeforeEach
  void clean() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    when(processStarter.startClaimRequest(anyString(), anyMap())).thenReturn(4242L);
  }

  private static IncomingDocument doc(String name, String content) {
    return new IncomingDocument(name, "text/csv", content.getBytes(StandardCharsets.UTF_8));
  }

  private static IncomingRequest upload(String content) {
    return IncomingRequest.upload("admin1", List.of(doc("claims.csv", content)));
  }

  private static IncomingRequest email(String messageId, String body, IncomingDocument... attachments) {
    return IncomingRequest.email("sender@example.com", "Claims batch", messageId, body, List.of(attachments));
  }

  @Test
  @DisplayName("R-1, R-2: upload saves request + 3 claims and starts the process with ids and SLAs only")
  void uploadCreatesClaimsAndStartsProcess() {
    var result = intake.ingest(upload(THREE_CLAIMS));

    assertThat(result.duplicate()).isFalse();
    assertThat(result.claimCount()).isEqualTo(3);
    assertThat(result.needsReview()).isFalse();

    var saved = requests.findByReferenceNo(result.referenceNo()).orElseThrow();
    assertThat(saved.getStatus()).isEqualTo(RequestStatus.TRIAGE);
    assertThat(saved.getProcessInstanceKey()).isEqualTo(4242L);
    assertThat(saved.getChannel()).isEqualTo(Channel.UPLOAD);
    assertThat(claims.findByRequestIdOrderById(saved.getId()))
        .extracting(c -> c.getClaimNumber() + ":" + c.getStatus())
        .containsExactly("CN-1:RECEIVED", "CN-2:RECEIVED", "CN-3:RECEIVED");
    assertThat(jdbc.queryForObject("select count(*) from request_document where request_id = ?", Integer.class, saved.getId()))
        .isEqualTo(1);

    @SuppressWarnings("unchecked")
    ArgumentCaptor<Map<String, Object>> vars = ArgumentCaptor.forClass(Map.class);
    verify(processStarter).startClaimRequest(any(), vars.capture());
    assertThat(vars.getValue())
        .containsOnlyKeys("requestId", "triageSla", "outcomeSla")
        .containsEntry("requestId", result.referenceNo())
        .containsEntry("triageSla", "PT2M")
        .containsEntry("outcomeSla", "PT3M");
  }

  @Test
  @DisplayName("O-1: intake audits the request's receipt (by the sender) and its move to triage")
  void auditsReceiptAndTriage() {
    var result = intake.ingest(upload(THREE_CLAIMS));

    var saved = requests.findByReferenceNo(result.referenceNo()).orElseThrow();
    assertThat(jdbc.queryForList(
            "select coalesce(from_status, '-') || '>' || to_status || ':' || actor from request_event"
                + " where request_id = ? order by id",
            String.class, saved.getId()))
        .containsExactly("->RECEIVED:admin1", "RECEIVED>TRIAGE:system");
  }

  @Test
  @DisplayName("R-1, DEC-9: simulated email stores body + attachments and parses CSV attachments")
  void emailParsesAttachments() {
    var result =
        intake.ingest(email("<m1@example.com>", "Please process.", doc("batch.csv", THREE_CLAIMS)));

    var saved = requests.findByReferenceNo(result.referenceNo()).orElseThrow();
    assertThat(saved.getChannel()).isEqualTo(Channel.EMAIL);
    assertThat(saved.getSourceMessageId()).isEqualTo("<m1@example.com>");
    assertThat(result.claimCount()).isEqualTo(3);
    assertThat(jdbc.queryForObject("select count(*) from request_document where request_id = ?", Integer.class, saved.getId()))
        .isEqualTo(2); // email body + attachment
  }

  @Test
  @DisplayName("R-1.3: the same Message-ID twice is ignored; no second process")
  void duplicateEmailIgnored() {
    var first = intake.ingest(email("<dup@example.com>", "b", doc("a.csv", THREE_CLAIMS)));
    var second = intake.ingest(email("<dup@example.com>", "b", doc("a.csv", THREE_CLAIMS)));

    assertThat(second.duplicate()).isTrue();
    assertThat(second.referenceNo()).isEqualTo(first.referenceNo());
    assertThat(requests.count()).isEqualTo(1);
    verify(processStarter, times(1)).startClaimRequest(anyString(), anyMap());
  }

  @Test
  @DisplayName("R-1.2: an unparseable file still starts the process, flagged needs_review")
  void unparseableStillGoesToTriage() {
    var result = intake.ingest(IncomingRequest.upload("admin1", List.of(doc("junk.csv", "hello,world\n1,2\n"))));

    assertThat(result.needsReview()).isTrue();
    assertThat(result.claimCount()).isZero();
    assertThat(result.problems()).isNotEmpty();
    var saved = requests.findByReferenceNo(result.referenceNo()).orElseThrow();
    assertThat(saved.isNeedsReview()).isTrue();
    assertThat(saved.getStatus()).isEqualTo(RequestStatus.TRIAGE);
    verify(processStarter).startClaimRequest(anyString(), anyMap());
  }

  @Test
  @DisplayName("R-1.2: an email with no CSV attachment is flagged needs_review")
  void emailWithoutCsvNeedsReview() {
    var result = intake.ingest(email("<m2@example.com>", "see attached photo",
        new IncomingDocument("photo.jpg", "image/jpeg", new byte[] {1, 2, 3})));

    assertThat(result.needsReview()).isTrue();
    assertThat(result.claimCount()).isZero();
  }

  @Test
  @DisplayName("R-1.2: some bad rows -> valid claims kept, request flagged needs_review")
  void partialRowsNeedReview() {
    var result = intake.ingest(upload(
        "claim_number,claim_type,claimant_name,amount,currency\nCN-1,GENERIC,Ann,ten,EUR\nCN-2,GENERIC,Bo,20,EUR\n"));

    assertThat(result.claimCount()).isEqualTo(1);
    assertThat(result.needsReview()).isTrue();
  }

  @Test
  @DisplayName("R-1.3: a resubmitted claim (same number + claimant ref) is flagged, not rejected")
  void duplicateClaimFlagged() {
    intake.ingest(upload(THREE_CLAIMS));
    var second = intake.ingest(upload(THREE_CLAIMS));

    var saved = requests.findByReferenceNo(second.referenceNo()).orElseThrow();
    assertThat(claims.findByRequestIdOrderById(saved.getId()))
        .hasSize(3)
        .allSatisfy(c -> assertThat(c.getDuplicateOf()).isNotNull());
    assertThat(second.duplicateClaims()).isEqualTo(3);
  }

  @Test
  @DisplayName("R-1.3: the same claim twice in one file is flagged on its second row")
  void duplicateWithinOneRequestFlagged() {
    var result = intake.ingest(upload("""
        claim_number,claim_type,claimant_name,claimant_ref,amount,currency
        CN-1,GENERIC,Ann,CUST-1,10,EUR
        CN-1,GENERIC,Ann,CUST-1,10,EUR
        CN-2,GENERIC,Bo,,20,EUR
        CN-2,GENERIC,Bo,,20,EUR
        CN-3,GENERIC,Cy,CUST-3,30,EUR
        """));

    var saved = requests.findByReferenceNo(result.referenceNo()).orElseThrow();
    var list = claims.findByRequestIdOrderById(saved.getId());
    assertThat(list).extracting(c -> c.getDuplicateOf())
        .containsExactly(null, list.get(0).getId(), null, list.get(2).getId(), null);
    assertThat(result.duplicateClaims()).isEqualTo(2);
  }

  @Test
  @DisplayName("R-1.2: over-long email headers and file names are stored shortened, not a failed intake")
  void overlongHeadersAreShortened() {
    String messageId = "<" + "m".repeat(600) + "@example.com>";
    var incoming = IncomingRequest.email("s".repeat(300) + "@example.com", "S".repeat(600), messageId, "body",
        List.of(doc("f".repeat(600) + ".csv", THREE_CLAIMS)));

    var result = intake.ingest(incoming);

    var saved = requests.findByReferenceNo(result.referenceNo()).orElseThrow();
    assertThat(saved.getSender()).hasSize(256);
    assertThat(saved.getSubject()).hasSize(512);
    assertThat(result.claimCount()).isEqualTo(3);
    assertThat(jdbc.queryForList("select length(filename) from request_document where request_id = ?",
        Integer.class, saved.getId())).allMatch(n -> n <= 512);
    // A Message-ID too long to store is kept as its hash, so duplicates are still recognised.
    assertThat(intake.ingest(incoming).duplicate()).isTrue();
  }

  @Test
  @DisplayName("R-1.4 / DEC-8: if the process cannot start, nothing is saved and the caller gets an error")
  void processStartFailureRollsBack() {
    when(processStarter.startClaimRequest(anyString(), anyMap()))
        .thenThrow(new ProcessStartException("Camunda unavailable", new RuntimeException()));

    assertThatThrownBy(() -> intake.ingest(upload(THREE_CLAIMS))).isInstanceOf(ProcessStartException.class);

    assertThat(requests.count()).isZero();
    assertThat(jdbc.queryForObject("select count(*) from claim", Integer.class)).isZero();
    assertThat(jdbc.queryForObject("select count(*) from request_document", Integer.class)).isZero();
    assertThat(jdbc.queryForObject("select count(*) from request_event", Integer.class)).isZero();
  }

  @Test
  @DisplayName("Reference numbers are unique and human-readable")
  void referenceNumbers() {
    var a = intake.ingest(upload(THREE_CLAIMS));
    var b = intake.ingest(upload(THREE_CLAIMS));

    assertThat(a.referenceNo()).matches("REQ-\\d{8}-[A-Z0-9]{6}").isNotEqualTo(b.referenceNo());
  }
}
