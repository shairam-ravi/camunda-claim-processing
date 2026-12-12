package com.claimprocessing.tasks;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.claimprocessing.actas.ActAsConfig;
import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.CurrentUser.Role;
import com.claimprocessing.actas.ForbiddenException;
import com.claimprocessing.tasks.TaskForms.CompleteTask;
import com.claimprocessing.tasks.TaskForms.RouteInput;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** HTTP mapping of the tasks facade and request cancel: act-as, status codes (U-1, R-6, R-3, R-3.3). */
@WebMvcTest(controllers = {TaskController.class, RequestController.class})
@Import(ActAsConfig.class)
class TaskControllerTest {

  static final CurrentUser ADMIN = new CurrentUser("admin1", "Avery Admin", Role.ADMIN);
  static final CurrentUser HANDLER = new CurrentUser("handler1", "Casey Handler", Role.HANDLER);

  @Autowired MockMvc mvc;
  @MockitoBean TaskService tasks;
  @MockitoBean RequestQueries queries;
  @MockitoBean AppUsers users;

  @BeforeEach
  void users() {
    when(users.find("admin1")).thenReturn(Optional.of(ADMIN));
    when(users.find("handler1")).thenReturn(Optional.of(HANDLER));
  }

  @Test
  @DisplayName("R-6: My tasks for the acting user")
  void myTasks() throws Exception {
    when(tasks.myTasks(HANDLER)).thenReturn(List.of(
        new EngineTask(7, EngineTask.VERIFY, "Verify claim", "handler1", List.of(), 70, null, "REQ-1", "42")));

    mvc.perform(get("/api/tasks").header("X-User", "handler1"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].key").value(7))
        .andExpect(jsonPath("$[0].name").value("Verify claim"))
        .andExpect(jsonPath("$[0].claimId").value("42"));
  }

  @Test
  @DisplayName("R-6: All tasks by a handler is a 403")
  void allTasksForbiddenForHandler() throws Exception {
    when(tasks.allTasks(HANDLER)).thenThrow(new ForbiddenException("handler1 is not an admin"));

    mvc.perform(get("/api/tasks").param("scope", "all").header("X-User", "handler1"))
        .andExpect(status().isForbidden());
  }

  @Test
  @DisplayName("U-1: the tasks facade needs an acting user (401)")
  void needsActingUser() throws Exception {
    mvc.perform(get("/api/tasks")).andExpect(status().isUnauthorized());
  }

  @Test
  @DisplayName("R-2: claim is a POST without body; a conflict is a 409")
  void claimConflictIs409() throws Exception {
    doThrow(new TaskConflictException("assigned to admin2")).when(tasks).claim(ADMIN, 5);

    mvc.perform(post("/api/tasks/5/claim").header("X-User", "admin1"))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.detail").value("assigned to admin2"));
  }

  @Test
  @DisplayName("R-3: reassign takes the new assignee")
  void assign() throws Exception {
    mvc.perform(post("/api/tasks/5/assign").header("X-User", "admin1")
            .contentType(MediaType.APPLICATION_JSON).content("{\"assignee\":\"handler2\"}"))
        .andExpect(status().isNoContent());
    verify(tasks).assign(ADMIN, 5, "handler2");
  }

  @Test
  @DisplayName("R-3: triage completion passes the routes; a validation failure is a 400")
  void completeTriage() throws Exception {
    var form = new CompleteTask(List.of(new RouteInput(42L, "MANUAL", null, null)), null, null);
    doThrow(new InvalidTaskInputException("Claim 42: a MANUAL route needs an assignee"))
        .when(tasks).complete(ADMIN, 5, form);

    mvc.perform(post("/api/tasks/5/complete").header("X-User", "admin1")
            .contentType(MediaType.APPLICATION_JSON)
            .content("{\"routes\":[{\"claimId\":42,\"mode\":\"MANUAL\"}]}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.detail").value("Claim 42: a MANUAL route needs an assignee"));
  }

  @Test
  @DisplayName("R-5.2: a decision completes with 204; unknown tasks are 404")
  void completeDecision() throws Exception {
    mvc.perform(post("/api/tasks/5/complete").header("X-User", "handler1")
            .contentType(MediaType.APPLICATION_JSON).content("{\"decision\":\"APPROVED\",\"reason\":\"ok\"}"))
        .andExpect(status().isNoContent());
    verify(tasks).complete(HANDLER, 5, new CompleteTask(null, "APPROVED", "ok"));

    doThrow(new TaskNotFoundException("no task 6")).when(tasks).complete(eq(HANDLER), eq(6L), any());
    mvc.perform(post("/api/tasks/6/complete").header("X-User", "handler1")
            .contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isNotFound());
  }

  @Test
  @DisplayName("DEC-8: Camunda unavailable is a 503")
  void engineUnavailable() throws Exception {
    doThrow(new EngineUnavailableException("down", null)).when(tasks).claim(any(), anyLong());

    mvc.perform(post("/api/tasks/5/claim").header("X-User", "admin1"))
        .andExpect(status().isServiceUnavailable());
  }

  @Test
  @DisplayName("R-3.3: cancel a request: 202, and 403 for a handler")
  void cancelRequest() throws Exception {
    mvc.perform(post("/api/requests/REQ-1/cancel").header("X-User", "admin1"))
        .andExpect(status().isAccepted());
    verify(tasks).cancelRequest(ADMIN, "REQ-1");

    doThrow(new ForbiddenException("handler1 is not an admin")).when(tasks).cancelRequest(HANDLER, "REQ-1");
    mvc.perform(post("/api/requests/REQ-1/cancel").header("X-User", "handler1"))
        .andExpect(status().isForbidden());
  }
}
