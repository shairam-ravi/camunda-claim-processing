package com.claimprocessing.tasks;

/** The submitted form fails validation (for example a manual route without an assignee): 400. */
public class InvalidTaskInputException extends RuntimeException {

  public InvalidTaskInputException(String message) {
    super(message);
  }
}
