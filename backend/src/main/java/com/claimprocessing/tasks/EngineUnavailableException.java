package com.claimprocessing.tasks;

/** Camunda could not be reached or failed unexpectedly; nothing was saved: 503. */
public class EngineUnavailableException extends RuntimeException {

  public EngineUnavailableException(String message, Throwable cause) {
    super(message, cause);
  }
}
