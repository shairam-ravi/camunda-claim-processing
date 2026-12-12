package com.claimprocessing.intake;

/** The process could not be started; intake rolls back and the caller retries (R-1.4, DEC-8). */
public class ProcessStartException extends RuntimeException {

  public ProcessStartException(String message, Throwable cause) {
    super(message, cause);
  }
}
