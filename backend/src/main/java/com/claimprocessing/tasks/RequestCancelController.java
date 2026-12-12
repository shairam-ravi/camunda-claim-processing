package com.claimprocessing.tasks;

import com.claimprocessing.actas.CurrentUser;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * R-3.3: an admin cancels a request. 202, because the process finishes the cancellation
 * (terminating or compensating) asynchronously; the request status shows when it is done.
 */
@RestController
public class RequestCancelController {

  private final TaskService tasks;

  public RequestCancelController(TaskService tasks) {
    this.tasks = tasks;
  }

  @PostMapping("/api/requests/{referenceNo}/cancel")
  public ResponseEntity<Void> cancel(CurrentUser user, @PathVariable String referenceNo) {
    tasks.cancelRequest(user, referenceNo);
    return ResponseEntity.accepted().build();
  }
}
