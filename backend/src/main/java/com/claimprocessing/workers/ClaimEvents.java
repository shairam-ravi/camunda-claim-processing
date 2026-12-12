package com.claimprocessing.workers;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * The append-only audit log (O-1), which doubles as the worker idempotency marker (O-2).
 *
 * <p>{@link #appendOnce} uses {@code on conflict do nothing} on {@code (claim_id, type, job_key)}
 * rather than catching a unique-key exception: in Postgres a failed insert aborts the whole
 * transaction, while "do nothing" leaves it usable and simply reports 0 rows.
 */
@Component
public class ClaimEvents {

  public static final String DECISION_RECORDED = "DECISION_RECORDED";
  public static final String DECISION_REVERTED = "DECISION_REVERTED";
  public static final String CANCELLED = "CANCELLED";
  public static final String ROUTED = "ROUTED";

  private final JdbcTemplate jdbc;

  public ClaimEvents(DataSource dataSource) {
    // Spring-managed DataSource: inside a JPA transaction this joins the same connection.
    this.jdbc = new JdbcTemplate(dataSource);
  }

  /**
   * Inserts the event unless this job already wrote it.
   *
   * @param payload flat string map stored as a jsonb object (null values are kept as JSON null)
   * @return true if the event was written now; false if it already existed (repeat job: no-op)
   */
  public boolean appendOnce(long claimId, String type, String actor, long jobKey, Map<String, String> payload) {
    var args = new Object[4 + payload.size() * 2];
    args[0] = claimId;
    args[1] = type;
    args[2] = actor;
    args[3] = jobKey;
    int i = 4;
    for (var entry : payload.entrySet()) {
      args[i++] = entry.getKey();
      args[i++] = entry.getValue();
    }
    String placeholders = String.join(", ", Collections.nCopies(payload.size() * 2, "?::text"));
    int rows = jdbc.update(
        "insert into claim_event (claim_id, type, actor, job_key, payload)"
            + " values (?, ?, ?, ?, jsonb_build_object(" + placeholders + "))"
            + " on conflict on constraint claim_event_job_uk do nothing",
        args);
    return rows == 1;
  }

  /** Payload of the latest event of this type for the claim, as text values. */
  public Optional<Map<String, String>> latestPayload(long claimId, String type) {
    return jdbc.query(
            "select key, value from jsonb_each_text("
                + " (select payload from claim_event where claim_id = ? and type = ? order by id desc limit 1))",
            rs -> {
              Map<String, String> payload = new HashMap<>();
              boolean any = false;
              while (rs.next()) {
                any = true;
                payload.put(rs.getString(1), rs.getString(2));
              }
              return any ? Optional.of(payload) : Optional.<Map<String, String>>empty();
            },
            claimId, type);
  }
}
