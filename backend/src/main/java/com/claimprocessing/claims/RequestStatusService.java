package com.claimprocessing.claims;

import java.util.Collection;
import java.util.List;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * The only way a request's status changes, so every change is audited in {@code request_event}
 * (O-1, DEC-14). {@link ClaimRequest#applyStatus} is package-private to enforce this at compile
 * time. Call within the caller's transaction: the status and its audit row commit together.
 */
@Component
public class RequestStatusService {

  public static final String SYSTEM = "system";

  private final JdbcTemplate jdbc;

  public RequestStatusService(DataSource dataSource) {
    this.jdbc = new JdbcTemplate(dataSource);
  }

  /** Audits the creation of a saved request in its initial status. */
  public void received(ClaimRequest request, String actor) {
    insert(request.getId(), null, request.getStatus(), actor, null);
  }

  /**
   * Moves a managed request to {@code to}, audit row first (O-2). Returns false, changing
   * nothing, if it is already in {@code to} or this job already made the change.
   */
  public boolean change(ClaimRequest request, RequestStatus to, String actor, Long jobKey) {
    RequestStatus from = request.getStatus();
    if (from == to || !insert(request.getId(), from, to, actor, jobKey)) {
      return false;
    }
    request.applyStatus(to);
    return true;
  }

  /**
   * Moves the request to {@code to} only if it is currently in one of {@code from}. Safe when
   * parallel jobs race: the row is locked and its status re-checked, so exactly one caller wins
   * and writes the audit row. Bypasses the JPA entity, so a request loaded earlier in the same
   * transaction is stale afterwards.
   */
  public boolean changeIfIn(String referenceNo, Collection<RequestStatus> from, RequestStatus to, String actor,
      Long jobKey) {
    String[] fromNames = from.stream().map(Enum::name).toArray(String[]::new);
    List<Object[]> changed = jdbc.query(
        con -> {
          var ps = con.prepareStatement(
              "with locked as ("
                  + "  select id, status from claim_request"
                  + "  where reference_no = ? and status = any (?) for update)"
                  + " update claim_request r set status = ?, updated_at = now()"
                  + " from locked where r.id = locked.id"
                  + " returning r.id, locked.status");
          ps.setString(1, referenceNo);
          ps.setArray(2, con.createArrayOf("varchar", fromNames));
          ps.setString(3, to.name());
          return ps;
        },
        (rs, i) -> new Object[] {rs.getLong(1), rs.getString(2)});
    if (changed.isEmpty()) {
      return false;
    }
    insert((Long) changed.getFirst()[0], RequestStatus.valueOf((String) changed.getFirst()[1]), to, actor, jobKey);
    return true;
  }

  private boolean insert(long requestId, RequestStatus from, RequestStatus to, String actor, Long jobKey) {
    return jdbc.update(
            "insert into request_event (request_id, from_status, to_status, actor, job_key)"
                + " values (?, ?, ?, ?, ?)"
                + " on conflict on constraint request_event_job_uk do nothing",
            requestId, from == null ? null : from.name(), to.name(), actor, jobKey)
        == 1;
  }
}
