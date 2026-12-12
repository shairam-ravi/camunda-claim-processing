package com.claimprocessing.actas;

/** The acting user lacks the role or the task for this action: 403. */
public class ForbiddenException extends RuntimeException {

  public ForbiddenException(String message) {
    super(message);
  }
}
