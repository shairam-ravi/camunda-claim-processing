package com.claimprocessing.tasks;

/** The task or request is not in a state that allows this action (for example claimed by someone else): 409. */
public class TaskConflictException extends RuntimeException {

  public TaskConflictException(String message) {
    super(message);
  }
}
