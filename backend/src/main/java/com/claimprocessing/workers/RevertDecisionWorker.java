package com.claimprocessing.workers;

import io.camunda.client.annotation.JobWorker;
import io.camunda.client.annotation.Variable;
import io.camunda.client.api.response.ActivatedJob;
import org.springframework.stereotype.Component;

/**
 * Job {@code revert-decision}: Task_revertDecision, the multi-instance compensation handler of
 * Record decision, once per recorded result (R-3.3, DEC-3).
 */
@Component
public class RevertDecisionWorker {

  private final DecisionService decisions;

  public RevertDecisionWorker(DecisionService decisions) {
    this.decisions = decisions;
  }

  @JobWorker(type = "revert-decision")
  public void handle(ActivatedJob job, @Variable("requestId") String requestId,
      @Variable("result") VerificationResult result) {
    decisions.revert(job.getKey(), requestId, result);
  }
}
