package com.claimprocessing.intake;

/** Upload rejected before intake: empty, too large, or not CSV (R-1). Mapped to 400. */
public class InvalidUploadException extends RuntimeException {

  public InvalidUploadException(String message) {
    super(message);
  }
}
