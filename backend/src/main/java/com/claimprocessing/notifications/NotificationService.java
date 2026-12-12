package com.claimprocessing.notifications;

import java.sql.Timestamp;
import java.util.List;
import javax.sql.DataSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * In-app notifications plus the logged email (R-4, DEC-6).
 *
 * <p>Idempotent on {@code (recipient, type, task_key)} (O-2): the row is the marker, inserted with
 * {@code on conflict do nothing}, and the email goes out only when the row is new. No transaction
 * spans a call, so each row commits before its email is sent and a retried job never sends twice.
 * An email failure is logged and swallowed: the in-app notification is what the UI relies on.
 */
@Service
public class NotificationService {

  public static final String TASK_CREATED = "TASK_CREATED";
  public static final String TASK_ASSIGNED = "TASK_ASSIGNED";
  public static final String SLA_BREACH = "SLA_BREACH";
  public static final String TRIAGE_OVERDUE = "TRIAGE_OVERDUE";

  /** The only candidate group in the BPMN; it means every active admin. */
  public static final String ADMIN_GROUP = "claims-admins";

  private static final Logger log = LoggerFactory.getLogger(NotificationService.class);
  private static final int POLL_LIMIT = 100;

  private final JdbcTemplate jdbc;
  private final EmailSender email;

  public NotificationService(DataSource dataSource, EmailSender email) {
    this.jdbc = new JdbcTemplate(dataSource);
    this.email = email;
  }

  /** Stores the notification and emails it. Returns false, doing nothing, if it already exists. */
  public boolean notify(String recipient, String type, String ref, long taskKey, String message) {
    int rows = jdbc.update(
        "insert into notification (recipient, type, ref, task_key, message) values (?, ?, ?, ?, ?)"
            + " on conflict on constraint notification_uk do nothing",
        recipient, type, ref, taskKey, message);
    if (rows == 0) {
      log.info("Notification {} for {} on task {} already sent; no-op", type, recipient, taskKey);
      return false;
    }
    sendEmail(recipient, message);
    return true;
  }

  private void sendEmail(String recipient, String message) {
    List<String> address = jdbc.queryForList(
        "select email from app_user where username = ? and active", String.class, recipient);
    if (address.isEmpty()) {
      log.warn("No active app_user '{}'; in-app notification only", recipient);
      return;
    }
    try {
      email.send(address.getFirst(), message, message + "\n\nOpen the claims app to see the task.");
    } catch (RuntimeException e) {
      log.warn("Email to {} failed; the in-app notification is kept", recipient, e);
    }
  }

  /** Usernames behind a candidate group. Unknown groups have no members. */
  public List<String> groupMembers(String group) {
    if (!ADMIN_GROUP.equals(group)) {
      log.warn("Unknown candidate group '{}'; nobody to notify", group);
      return List.of();
    }
    return jdbc.queryForList(
        "select username from app_user where role = 'ADMIN' and active order by username", String.class);
  }

  /** The recipient's notifications with an id above {@code afterId}, oldest first (polling). */
  public List<Notification> after(String recipient, long afterId) {
    return jdbc.query(
        "select id, recipient, type, ref, task_key, message, created_at, read_at from notification"
            + " where recipient = ? and id > ? order by id limit " + POLL_LIMIT,
        (rs, i) -> new Notification(
            rs.getLong("id"),
            rs.getString("recipient"),
            rs.getString("type"),
            rs.getString("ref"),
            rs.getObject("task_key", Long.class),
            rs.getString("message"),
            rs.getTimestamp("created_at").toInstant(),
            toInstant(rs.getTimestamp("read_at"))),
        recipient, afterId);
  }

  private static java.time.Instant toInstant(Timestamp ts) {
    return ts == null ? null : ts.toInstant();
  }
}
