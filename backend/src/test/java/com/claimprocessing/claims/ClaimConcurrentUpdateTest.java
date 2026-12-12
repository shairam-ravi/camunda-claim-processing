package com.claimprocessing.claims;

import static org.assertj.core.api.Assertions.assertThat;

import com.claimprocessing.TestcontainersConfiguration;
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
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * R-7: the SLA flag is set by its own update (the SLA worker). A transaction that loaded the claim
 * earlier and then saves another change must not write the old flag back.
 */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Import(TestcontainersConfiguration.class)
class ClaimConcurrentUpdateTest {

  @Autowired ClaimRepository claims;
  @Autowired ClaimRequestRepository requests;
  @Autowired PlatformTransactionManager txManager;
  @Autowired DataSource dataSource;

  long claimId;

  @BeforeEach
  void seed() {
    var jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    long requestId = requests.save(new ClaimRequest("REQ-20261212-CCU001", Channel.UPLOAD, "admin1", null, null)).getId();
    var claim = new Claim(requestId, "CN-1", "GENERIC", "Ann", null, BigDecimal.ONE, "EUR", null, null, Map.of());
    claim.route("MANUAL", "handler1", "admin1");
    claimId = claims.save(claim).getId();
  }

  @Test
  @DisplayName("R-7: a reassignment saved after the SLA worker flagged the claim keeps the breach flag")
  void slaFlagSurvivesConcurrentReassignment() {
    var outer = new TransactionTemplate(txManager);
    var separate = new TransactionTemplate(txManager);
    separate.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);

    outer.executeWithoutResult(status -> {
      Claim loaded = claims.findById(claimId).orElseThrow(); // sla_breached = false in this snapshot
      separate.executeWithoutResult(s -> claims.markSlaBreached(claimId)); // the SLA worker commits
      loaded.reassign("handler2", "admin2");
    });

    var after = claims.findById(claimId).orElseThrow();
    assertThat(after.getAssignee()).isEqualTo("handler2");
    assertThat(after.isSlaBreached()).as("breach flag kept").isTrue();
  }
}
