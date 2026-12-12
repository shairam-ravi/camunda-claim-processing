package com.claimprocessing.tasks;

import static org.assertj.core.api.Assertions.assertThat;

import com.claimprocessing.TestcontainersConfiguration;
import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.CurrentUser.Role;
import com.claimprocessing.claims.Channel;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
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

/** Read side for the Requests page and the user pickers (R-3.1, R-3.3, U-1). */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Import({TestcontainersConfiguration.class, RequestQueries.class, AppUsers.class})
class RequestQueriesTest {

  @Autowired RequestQueries queries;
  @Autowired AppUsers users;
  @Autowired ClaimRequestRepository requests;
  @Autowired ClaimRepository claims;
  @Autowired DataSource dataSource;

  JdbcTemplate jdbc;

  @BeforeEach
  void clean() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from claim_request");
    jdbc.update("update app_user set active = true");
  }

  private long request(String ref, String status, int claimCount) {
    long id = requests.save(new ClaimRequest(ref, Channel.UPLOAD, "admin1", "Batch " + ref, null)).getId();
    jdbc.update("update claim_request set status = ? where id = ?", status, id);
    for (int i = 0; i < claimCount; i++) {
      claims.save(new Claim(id, ref + "-" + i, "GENERIC", "Ann", null, BigDecimal.ONE, "EUR", null, null, Map.of()));
    }
    return id;
  }

  @Test
  @DisplayName("R-3.3: requests are listed newest first, with status and claim count")
  void listsRecentRequests() {
    long older = request("REQ-A", "COMPLETED", 2);
    request("REQ-B", "TRIAGE", 3);
    jdbc.update("update claim_request set received_at = received_at - interval '1 hour' where id = ?", older);

    var list = queries.recentRequests();

    assertThat(list).extracting(RequestQueries.RequestSummary::referenceNo).containsExactly("REQ-B", "REQ-A");
    var newest = list.getFirst();
    assertThat(newest.status()).isEqualTo("TRIAGE");
    assertThat(newest.claimCount()).isEqualTo(3);
    assertThat(newest.sender()).isEqualTo("admin1");
    assertThat(newest.subject()).isEqualTo("Batch REQ-B");
    assertThat(newest.receivedAt()).isNotNull();
  }

  @Test
  @DisplayName("R-3.1, U-1: active users for the switcher and assignee pickers, admins first")
  void listsActiveUsers() {
    jdbc.update("update app_user set active = false where username = 'handler3'");

    assertThat(users.activeUsers())
        .extracting(CurrentUser::username)
        .containsExactly("admin1", "admin2", "handler1", "handler2");
    assertThat(users.activeUsers().getFirst())
        .isEqualTo(new CurrentUser("admin1", "Avery Admin", Role.ADMIN));
  }
}
