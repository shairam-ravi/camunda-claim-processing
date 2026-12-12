package com.claimprocessing.workers;

import io.camunda.client.annotation.JobWorker;
import io.camunda.client.annotation.Variable;
import io.camunda.client.api.response.ActivatedJob;
import org.springframework.stereotype.Component;

/** Jobs {@code mark-request-rejected} (R-3.2) and {@code mark-request-cancelled} (R-3.3). */
@Component
public class RequestStatusWorkers {

  private final RequestLifecycleService lifecycle;

  public RequestStatusWorkers(RequestLifecycleService lifecycle) {
    this.lifecycle = lifecycle;
  }

  @JobWorker(type = "mark-request-rejected")
  public void markRejected(ActivatedJob job, @Variable("requestId") String requestId) {
    lifecycle.markRejected(job.getKey(), requestId);
  }

  @JobWorker(type = "mark-request-cancelled")
  public void markCancelled(ActivatedJob job, @Variable("requestId") String requestId) {
    lifecycle.markCancelled(job.getKey(), requestId);
  }
}
