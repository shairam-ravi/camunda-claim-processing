package com.claimprocessing.actas;

import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The active users, for the "acting as" switcher and the assignee pickers (U-1, R-3.1). Open
 * without {@code X-User}, so the switcher can load before anyone is chosen; with act-as anyone can
 * be anyone anyway (DEC-5).
 */
@RestController
public class UserController {

  private final AppUsers users;

  public UserController(AppUsers users) {
    this.users = users;
  }

  @GetMapping("/api/users")
  public List<CurrentUser> list() {
    return users.activeUsers();
  }
}
