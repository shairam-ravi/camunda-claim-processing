package com.claimprocessing;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.JdbcTemplate;

/** Flyway V1: tables, seed data, and the unique keys that make workers idempotent (O-2). */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import(TestcontainersConfiguration.class)
class SchemaMigrationTest {

  @Autowired DataSource dataSource;
  JdbcTemplate jdbc;

  @BeforeEach
  void setUp() {
    jdbc = new JdbcTemplate(dataSource);
  }

  private long newRequest(String messageId) {
    return jdbc.queryForObject(
        "insert into claim_request (reference_no, channel, sender, source_message_id, status)"
            + " values (?, 'EMAIL', 'a@example.com', ?, 'RECEIVED') returning id",
        Long.class,
        "REF-" + System.nanoTime(),
        messageId);
  }

  private long newClaim(long requestId) {
    return jdbc.queryForObject(
        "insert into claim (request_id, claim_number, claim_type, claimant_name, amount, currency, status)"
            + " values (?, 'CN-1', 'GENERIC', 'Ann', 10.00, 'EUR', 'RECEIVED') returning id",
        Long.class,
        requestId);
  }

  @Test
  @DisplayName("V1 creates all MVP tables")
  void createsTables() {
    var tables =
        jdbc.queryForList(
            "select table_name from information_schema.tables where table_schema = 'public'",
            String.class);
    assertThat(tables)
        .contains(
            "claim_request", "claim", "claim_type_def", "claim_event", "app_user", "notification",
            "request_event");
  }

  @Test
  @DisplayName("O-1, O-2: request_event (request_id, to_status, job_key) is unique")
  void requestEventIdempotencyKey() {
    long requestId = newRequest(null);
    String insert =
        "insert into request_event (request_id, from_status, to_status, actor, job_key)"
            + " values (?, 'AWAITING_APPROVAL', 'COMPLETED', 'system', 42)";
    jdbc.update(insert, requestId);
    assertThatThrownBy(() -> jdbc.update(insert, requestId))
        .isInstanceOf(DataIntegrityViolationException.class);
  }

  @Test
  @DisplayName("R-5.1: claim types seeded with their DMN decision ids")
  void seedsClaimTypes() {
    var rows = jdbc.queryForList("select code, dmn_decision_id from claim_type_def order by code");
    assertThat(rows)
        .extracting(r -> r.get("code") + "=" + r.get("dmn_decision_id"))
        .containsExactly(
            "EXPENSE=auto-verify-expense",
            "GENERIC=auto-verify-generic",
            "INSURANCE=auto-verify-insurance");
  }

  @Test
  @DisplayName("U-1: demo users seeded with roles for the act-as switcher")
  void seedsUsers() {
    assertThat(jdbc.queryForObject("select count(*) from app_user where role = 'ADMIN' and active", Integer.class))
        .isGreaterThanOrEqualTo(2);
    assertThat(jdbc.queryForObject("select count(*) from app_user where role = 'HANDLER' and active", Integer.class))
        .isGreaterThanOrEqualTo(2);
  }

  @Test
  @DisplayName("R-1.3: the same email Message-ID cannot be stored twice; uploads (null) can")
  void sourceMessageIdUnique() {
    newRequest("<m1@example.com>");
    newRequest(null);
    newRequest(null);
    assertThatThrownBy(() -> newRequest("<m1@example.com>"))
        .isInstanceOf(DataIntegrityViolationException.class);
  }

  @Test
  @DisplayName("O-2: claim_event (claim_id, type, job_key) is unique")
  void claimEventIdempotencyKey() {
    long claimId = newClaim(newRequest(null));
    String insert =
        "insert into claim_event (claim_id, type, actor, job_key) values (?, 'DECISION_RECORDED', 'system', 42)";
    jdbc.update(insert, claimId);
    assertThatThrownBy(() -> jdbc.update(insert, claimId))
        .isInstanceOf(DataIntegrityViolationException.class);
  }

  @Test
  @DisplayName("O-2: notification (recipient, type, task_key) is unique")
  void notificationIdempotencyKey() {
    String insert =
        "insert into notification (recipient, type, ref, task_key, message) values ('admin1', 'TASK_CREATED', 'REQ-1', 7, 'm')";
    jdbc.update(insert);
    assertThatThrownBy(() -> jdbc.update(insert)).isInstanceOf(DataIntegrityViolationException.class);
  }

  @Test
  @DisplayName("A claim must belong to an existing request")
  void claimRequiresRequest() {
    assertThatThrownBy(() -> newClaim(999_999L)).isInstanceOf(DataIntegrityViolationException.class);
  }
}
