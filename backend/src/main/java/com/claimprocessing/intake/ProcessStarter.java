package com.claimprocessing.intake;

import java.util.Map;

/** Port to the workflow engine, so intake can be tested without Camunda. */
public interface ProcessStarter {

  /**
   * Starts the claim-request process.
   *
   * @return the process instance key
   * @throws ProcessStartException if the engine is unavailable or rejects the command
   */
  long startClaimRequest(String requestId, Map<String, Object> variables);
}
