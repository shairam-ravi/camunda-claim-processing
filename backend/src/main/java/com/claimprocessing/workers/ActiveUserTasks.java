package com.claimprocessing.workers;

import java.util.Optional;

/**
 * The user task currently open in a process instance, read from Camunda. SLA notifications need it
 * because the task's assignee can differ from the process variables (R-7: "current assignee").
 */
public interface ActiveUserTasks {

  record ActiveTask(long userTaskKey, String elementId, String assignee) {}

  Optional<ActiveTask> find(long processInstanceKey);
}
