package com.claimprocessing.tasks;

import java.time.Instant;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Read side for the Requests page: the most recent requests with their status and claim count. */
@Component
public class RequestQueries {

  static final int LIMIT = 100;

  public record RequestSummary(
      String referenceNo, String channel, String sender, String subject, String status, boolean needsReview,
      Instant receivedAt, int claimCount, String triagedBy, Integer approvedCount, Integer rejectedCount) {}

  private final JdbcTemplate jdbc;

  public RequestQueries(DataSource dataSource) {
    this.jdbc = new JdbcTemplate(dataSource);
  }

  public List<RequestSummary> recentRequests() {
    return jdbc.query(
        "select r.reference_no, r.channel, r.sender, r.subject, r.status, r.needs_review, r.received_at,"
            + " (select count(*) from claim c where c.request_id = r.id) as claim_count,"
            + " r.triaged_by, r.approved_count, r.rejected_count"
            + " from claim_request r order by r.received_at desc, r.id desc limit " + LIMIT,
        (rs, i) -> new RequestSummary(
            rs.getString("reference_no"),
            rs.getString("channel"),
            rs.getString("sender"),
            rs.getString("subject"),
            rs.getString("status"),
            rs.getBoolean("needs_review"),
            rs.getTimestamp("received_at").toInstant(),
            rs.getInt("claim_count"),
            rs.getString("triaged_by"),
            rs.getObject("approved_count", Integer.class),
            rs.getObject("rejected_count", Integer.class)));
  }
}
