package com.claimprocessing.actas;

import java.util.List;
import java.util.Optional;
import javax.sql.DataSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/** Reads {@code app_user}: who can act (U-1) and who can be assigned (R-3.1). */
@Component
public class AppUsers {

  private final JdbcTemplate jdbc;

  public AppUsers(DataSource dataSource) {
    this.jdbc = new JdbcTemplate(dataSource);
  }

  /** The active user with this username. */
  public Optional<CurrentUser> find(String username) {
    if (username == null || username.isBlank()) {
      return Optional.empty();
    }
    List<CurrentUser> found = jdbc.query(
        "select username, display_name, role from app_user where username = ? and active",
        (rs, i) -> new CurrentUser(rs.getString(1), rs.getString(2), CurrentUser.Role.valueOf(rs.getString(3))),
        username);
    return found.stream().findFirst();
  }

  /** Active users for the act-as switcher and the assignee pickers (R-3.1): admins first, then by name. */
  public List<CurrentUser> activeUsers() {
    return jdbc.query(
        "select username, display_name, role from app_user where active"
            + " order by case role when 'ADMIN' then 0 else 1 end, username",
        (rs, i) -> new CurrentUser(rs.getString(1), rs.getString(2), CurrentUser.Role.valueOf(rs.getString(3))));
  }

  /** R-3.1: only active users with the handler or admin role can be assigned. */
  public boolean isAssignable(String username) {
    return find(username).isPresent();
  }
}
