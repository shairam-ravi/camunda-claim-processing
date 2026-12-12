package com.claimprocessing.tasks;

import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.tasks.RequestQueries.RequestSummary;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Claim requests for the Requests page: the recent list (any active user) and cancel (R-3.3,
 * admins). Cancel answers 202, because the process finishes the cancellation (terminating or
 * compensating) asynchronously; the request status shows when it is done. Upload is in
 * {@code IntakeController}.
 */
@RestController
public class RequestController {

  private final TaskService tasks;
  private final RequestQueries queries;

  public RequestController(TaskService tasks, RequestQueries queries) {
    this.tasks = tasks;
    this.queries = queries;
  }

  @GetMapping("/api/requests")
  public List<RequestSummary> list(CurrentUser user) {
    return queries.recentRequests();
  }

  @PostMapping("/api/requests/{referenceNo}/cancel")
  public ResponseEntity<Void> cancel(CurrentUser user, @PathVariable String referenceNo) {
    tasks.cancelRequest(user, referenceNo);
    return ResponseEntity.accepted().build();
  }
}
