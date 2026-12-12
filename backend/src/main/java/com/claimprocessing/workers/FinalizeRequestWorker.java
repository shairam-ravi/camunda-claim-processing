package com.claimprocessing.workers;

import io.camunda.client.annotation.JobWorker;
import io.camunda.client.annotation.Variable;
import io.camunda.client.api.response.ActivatedJob;
import org.springframework.stereotype.Component;

/** Job {@code finalize-request}: Task_finalizeRequest, after the outcome is approved (R-5.3). */
@Component
public class FinalizeRequestWorker {

  private final RequestLifecycleService lifecycle;

  public FinalizeRequestWorker(RequestLifecycleService lifecycle) {
    this.lifecycle = lifecycle;
  }

  @JobWorker(type = "finalize-request")
  public void handle(ActivatedJob job, @Variable("requestId") String requestId) {
    lifecycle.finalizeRequest(job.getKey(), requestId);
  }
}
