package com.claimprocessing.actas;

/** {@code X-User} is missing, or names no active user: 401. */
public class NoActingUserException extends RuntimeException {

  public NoActingUserException(String message) {
    super(message);
  }
}
