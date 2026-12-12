package com.claimprocessing.tasks;

import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * What the tasks facade needs from Camunda. Failures surface as {@link TaskNotFoundException},
 * {@link TaskConflictException} or {@link EngineUnavailableException}.
 */
public interface TaskEngine {

  /** Every open (CREATED) user task. */
  List<EngineTask> openTasks();

  Optional<EngineTask> openTask(long key);

  /** Assigns the task; with {@code allowOverride} false, an already assigned task is a conflict. */
  void assign(long key, String assignee, boolean allowOverride);

  void complete(long key, Map<String, Object> variables);

  /** R-3.3: publishes the cancel message, correlated by {@code requestId}. */
  void publishCancel(String requestId);
}
