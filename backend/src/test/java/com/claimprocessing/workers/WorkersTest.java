package com.claimprocessing.workers;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.camunda.client.api.response.ActivatedJob;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;

/** The @JobWorker adapters: job key + variables go to the service; failures are not swallowed (O-2). */
class WorkersTest {

  static final String REF = "REQ-20261212-WRK001";
  static final VerificationResult RESULT = new VerificationResult("7", "APPROVED", "ok", "handler1");

  DecisionService decisions = mock(DecisionService.class);
  RequestLifecycleService lifecycle = mock(RequestLifecycleService.class);
  ActivatedJob job = mock(ActivatedJob.class);

  @BeforeEach
  void jobKey() {
    when(job.getKey()).thenReturn(42L);
  }

  @Test
  @DisplayName("R-5.3: record-decision passes job key, requestId and result")
  void recordDecision() {
    new RecordDecisionWorker(decisions).handle(job, REF, RESULT);
    verify(decisions).record(42L, REF, RESULT);
  }

  @Test
  @DisplayName("R-3.3: revert-decision passes job key, requestId and result")
  void revertDecision() {
    new RevertDecisionWorker(decisions).handle(job, REF, RESULT);
    verify(decisions).revert(42L, REF, RESULT);
  }

  @Test
  @DisplayName("R-5.3, R-3.2, R-3.3: request status workers pass job key and requestId")
  void statusWorkers() {
    new FinalizeRequestWorker(lifecycle).handle(job, REF);
    var status = new RequestStatusWorkers(lifecycle);
    status.markRejected(job, REF);
    status.markCancelled(job, REF);

    verify(lifecycle).finalizeRequest(42L, REF);
    verify(lifecycle).markRejected(42L, REF);
    verify(lifecycle).markCancelled(42L, REF);
  }

  @Test
  @DisplayName("O-2: a technical failure propagates so the job is failed and retried, then becomes an incident")
  void technicalFailurePropagates() {
    doThrow(new DataAccessResourceFailureException("db down"))
        .when(decisions).record(anyLong(), anyString(), any());

    assertThatThrownBy(() -> new RecordDecisionWorker(decisions).handle(job, REF, RESULT))
        .isInstanceOf(DataAccessResourceFailureException.class);
  }
}
