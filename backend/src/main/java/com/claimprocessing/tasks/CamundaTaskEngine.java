package com.claimprocessing.tasks;

import io.camunda.client.CamundaClient;
import io.camunda.client.api.command.ClientHttpException;
import io.camunda.client.api.search.enums.UserTaskState;
import io.camunda.client.api.search.response.UserTask;
import io.camunda.client.api.search.response.Variable;
import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;
import org.springframework.stereotype.Component;

/**
 * {@link TaskEngine} over the Camunda 8 REST API: user-task search, assign, complete and message
 * publish, with one service client (DEC-5). Search reads secondary storage, so a task can take a
 * moment to appear after it is created.
 */
@Component
public class CamundaTaskEngine implements TaskEngine {

  static final String CANCEL_MESSAGE = "RequestCancelled";
  private static final int PAGE_LIMIT = 200;

  private final CamundaClient client;

  public CamundaTaskEngine(CamundaClient client) {
    this.client = client;
  }

  @Override
  public List<EngineTask> openTasks() {
    return call("search user tasks", () -> client.newUserTaskSearchRequest()
        .filter(f -> f.state(UserTaskState.CREATED))
        .page(p -> p.limit(PAGE_LIMIT))
        .send()
        .join()
        .items()
        .stream()
        .map(this::toEngineTask)
        .toList());
  }

  @Override
  public Optional<EngineTask> openTask(long key) {
    return call("find user task " + key, () -> client.newUserTaskSearchRequest()
        .filter(f -> f.userTaskKey(key).state(UserTaskState.CREATED))
        .send()
        .join()
        .items()
        .stream()
        .findFirst()
        .map(this::toEngineTask));
  }

  @Override
  public void assign(long key, String assignee, boolean allowOverride) {
    call("assign user task " + key, () -> client.newAssignUserTaskCommand(key)
        .assignee(assignee)
        .allowOverride(allowOverride)
        .send()
        .join());
  }

  @Override
  public void complete(long key, Map<String, Object> variables) {
    call("complete user task " + key, () -> client.newCompleteUserTaskCommand(key)
        .variables(variables)
        .send()
        .join());
  }

  @Override
  public void publishCancel(String requestId) {
    // The message id makes a double click publish once; the short TTL keeps it from lingering.
    call("publish cancel for " + requestId, () -> client.newPublishMessageCommand()
        .messageName(CANCEL_MESSAGE)
        .correlationKey(requestId)
        .messageId("cancel-" + requestId)
        .timeToLive(Duration.ofMinutes(1))
        .send()
        .join());
  }

  private EngineTask toEngineTask(UserTask t) {
    Map<String, String> vars = linkVariables(t.getUserTaskKey());
    return new EngineTask(
        t.getUserTaskKey(),
        t.getElementId(),
        t.getName(),
        t.getAssignee(),
        t.getCandidateGroups() == null ? List.of() : t.getCandidateGroups(),
        t.getProcessInstanceKey(),
        t.getCreationDate(),
        vars.get("requestId"),
        vars.get("claimId"));
  }

  /** {@code requestId} and {@code claimId}, as visible from the task's scope. */
  private Map<String, String> linkVariables(long userTaskKey) {
    Map<String, String> vars = new HashMap<>();
    for (Variable v : client.newUserTaskEffectiveVariableSearchRequest(userTaskKey)
        .filter(f -> f.name(p -> p.in("requestId", "claimId")))
        .send()
        .join()
        .items()) {
      vars.put(v.getName(), unquote(v.getValue()));
    }
    return vars;
  }

  /** Variable values come back as JSON: strings are quoted, numbers are not. */
  static String unquote(String json) {
    if (json == null || "null".equals(json)) {
      return null;
    }
    return json.length() >= 2 && json.startsWith("\"") && json.endsWith("\"")
        ? json.substring(1, json.length() - 1)
        : json;
  }

  private static <T> T call(String what, Supplier<T> action) {
    try {
      return action.get();
    } catch (ClientHttpException e) {
      if (e.code() == 404) {
        throw new TaskNotFoundException("Camunda could not " + what + ": not found");
      }
      if (e.code() == 409) {
        throw new TaskConflictException("Camunda could not " + what + ": " + e.getMessage());
      }
      throw new EngineUnavailableException("Camunda could not " + what, e);
    } catch (RuntimeException e) {
      throw new EngineUnavailableException("Camunda could not " + what, e);
    }
  }
}
