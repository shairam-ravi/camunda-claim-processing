package com.claimprocessing.tasks;

import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.tasks.TaskForms.AssignTask;
import com.claimprocessing.tasks.TaskForms.CompleteTask;
import com.claimprocessing.tasks.TaskForms.TaskDetail;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** The tasks facade (R-6, DEC-7). The acting user comes from {@code X-User} (U-1). */
@RestController
@RequestMapping("/api/tasks")
public class TaskController {

  private final TaskService tasks;

  public TaskController(TaskService tasks) {
    this.tasks = tasks;
  }

  /** {@code scope=mine} (default): My tasks. {@code scope=all}: All tasks, admins only. */
  @GetMapping
  public List<EngineTask> list(CurrentUser user, @RequestParam(defaultValue = "mine") String scope) {
    return "all".equalsIgnoreCase(scope) ? tasks.allTasks(user) : tasks.myTasks(user);
  }

  @GetMapping("/{key}")
  public TaskDetail detail(CurrentUser user, @PathVariable long key) {
    return tasks.detail(user, key);
  }

  @PostMapping("/{key}/claim")
  public ResponseEntity<Void> claim(CurrentUser user, @PathVariable long key) {
    tasks.claim(user, key);
    return ResponseEntity.noContent().build();
  }

  @PostMapping("/{key}/assign")
  public ResponseEntity<Void> assign(CurrentUser user, @PathVariable long key, @RequestBody AssignTask body) {
    tasks.assign(user, key, body.assignee());
    return ResponseEntity.noContent().build();
  }

  @PostMapping("/{key}/complete")
  public ResponseEntity<Void> complete(CurrentUser user, @PathVariable long key,
      @RequestBody(required = false) CompleteTask body) {
    tasks.complete(user, key, body);
    return ResponseEntity.noContent().build();
  }
}
