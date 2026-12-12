package com.claimprocessing.actas;

/**
 * The acting user (U-1, DEC-5): resolved from the {@code X-User} header and looked up in
 * {@code app_user}. Declare it as a controller parameter to require an acting user.
 */
public record CurrentUser(String username, String displayName, Role role) {

  public enum Role { ADMIN, HANDLER }

  public boolean isAdmin() {
    return role == Role.ADMIN;
  }

  /** Throws {@link ForbiddenException} (403) unless the user is an admin. */
  public void requireAdmin() {
    if (!isAdmin()) {
      throw new ForbiddenException(username + " is not an admin");
    }
  }
}
