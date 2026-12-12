package com.claimprocessing.intake;

import io.camunda.client.CamundaClient;
import java.util.Map;
import org.springframework.stereotype.Component;

/** Starts {@code claim-request} on Camunda 8; any client failure becomes a {@link ProcessStartException}. */
@Component
class CamundaProcessStarter implements ProcessStarter {

  static final String PROCESS_ID = "claim-request";

  private final CamundaClient client;

  CamundaProcessStarter(CamundaClient client) {
    this.client = client;
  }

  @Override
  public long startClaimRequest(String requestId, Map<String, Object> variables) {
    try {
      return client
          .newCreateInstanceCommand()
          .bpmnProcessId(PROCESS_ID)
          .latestVersion()
          .variables(variables)
          .send()
          .join()
          .getProcessInstanceKey();
    } catch (RuntimeException e) {
      throw new ProcessStartException("Could not start " + PROCESS_ID + " for " + requestId, e);
    }
  }
}
