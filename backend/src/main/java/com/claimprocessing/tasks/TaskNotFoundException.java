package com.claimprocessing.tasks;

/** No such open task or request: 404. */
public class TaskNotFoundException extends RuntimeException {

  public TaskNotFoundException(String message) {
    super(message);
  }
}
