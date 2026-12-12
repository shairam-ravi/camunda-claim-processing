package com.claimprocessing.workers;

import io.camunda.client.CamundaClient;
import io.camunda.client.api.search.enums.UserTaskState;
import java.util.Optional;
import org.springframework.stereotype.Component;

/**
 * Looks the open user task up with Camunda's user-task search. Each of our process instances has
 * at most one user task open at a time, so the first match is the one whose SLA fired. A search
 * failure throws, so the job is retried and then becomes an incident (O-2).
 */
@Component
public class CamundaActiveUserTasks implements ActiveUserTasks {

  private final CamundaClient client;

  public CamundaActiveUserTasks(CamundaClient client) {
    this.client = client;
  }

  @Override
  public Optional<ActiveTask> find(long processInstanceKey) {
    return client.newUserTaskSearchRequest()
        .filter(f -> f.processInstanceKey(processInstanceKey).state(UserTaskState.CREATED))
        .send()
        .join()
        .items()
        .stream()
        .findFirst()
        .map(t -> new ActiveTask(t.getUserTaskKey(), t.getElementId(), t.getAssignee()));
  }
}
