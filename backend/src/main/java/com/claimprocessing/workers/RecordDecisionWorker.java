package com.claimprocessing.workers;

import io.camunda.client.annotation.JobWorker;
import io.camunda.client.annotation.Variable;
import io.camunda.client.api.response.ActivatedJob;
import org.springframework.stereotype.Component;

/** Job {@code record-decision}: Task_recordDecision, once per verification result (R-5.3). */
@Component
public class RecordDecisionWorker {

  private final DecisionService decisions;

  public RecordDecisionWorker(DecisionService decisions) {
    this.decisions = decisions;
  }

  @JobWorker(type = "record-decision")
  public void handle(ActivatedJob job, @Variable("requestId") String requestId,
      @Variable("result") VerificationResult result) {
    decisions.record(job.getKey(), requestId, result);
  }
}
