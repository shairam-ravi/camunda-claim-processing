package com.claimprocessing.intake;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** RFC 9457 problem responses for intake errors. */
@RestControllerAdvice
class IntakeExceptionHandler {

  private static final Logger log = LoggerFactory.getLogger(IntakeExceptionHandler.class);

  @ExceptionHandler(InvalidUploadException.class)
  ProblemDetail invalidUpload(InvalidUploadException e) {
    return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, e.getMessage());
  }

  /** R-1.4 / DEC-8: nothing was saved; the caller can safely retry. */
  @ExceptionHandler(ProcessStartException.class)
  ProblemDetail processStartFailed(ProcessStartException e) {
    log.warn("Intake rolled back: {}", e.getMessage(), e.getCause());
    var problem = ProblemDetail.forStatusAndDetail(
        HttpStatus.SERVICE_UNAVAILABLE, "The workflow engine is unavailable. Nothing was saved; please retry.");
    problem.setTitle("Process could not be started");
    return problem;
  }
}
