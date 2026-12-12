package com.claimprocessing.tasks;

import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.claimprocessing.actas.ActAsConfig;
import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.CurrentUser.Role;
import com.claimprocessing.actas.UserController;
import com.claimprocessing.tasks.RequestQueries.RequestSummary;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** GET /api/requests and GET /api/users for the step-8 pages (R-3.1, R-3.3, U-1). */
@WebMvcTest(controllers = {RequestController.class, UserController.class})
@Import(ActAsConfig.class)
class ReadEndpointsTest {

  static final CurrentUser HANDLER = new CurrentUser("handler1", "Casey Handler", Role.HANDLER);

  @Autowired MockMvc mvc;
  @MockitoBean RequestQueries queries;
  @MockitoBean TaskService tasks;
  @MockitoBean AppUsers users;

  @Test
  @DisplayName("R-3.3: any active user can list requests")
  void listsRequests() throws Exception {
    when(users.find("handler1")).thenReturn(Optional.of(HANDLER));
    when(queries.recentRequests()).thenReturn(List.of(new RequestSummary("REQ-1", "UPLOAD", "admin1", null,
        "TRIAGE", false, Instant.parse("2026-12-12T09:00:00Z"), 3, null, null, null)));

    mvc.perform(get("/api/requests").header("X-User", "handler1"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].referenceNo").value("REQ-1"))
        .andExpect(jsonPath("$[0].status").value("TRIAGE"))
        .andExpect(jsonPath("$[0].claimCount").value(3));
  }

  @Test
  @DisplayName("U-1: listing requests needs an acting user")
  void requestsNeedActingUser() throws Exception {
    mvc.perform(get("/api/requests")).andExpect(status().isUnauthorized());
  }

  @Test
  @DisplayName("U-1: the user list is open, so the switcher can load before anyone is chosen")
  void listsUsersWithoutActingUser() throws Exception {
    when(users.activeUsers()).thenReturn(List.of(new CurrentUser("admin1", "Avery Admin", Role.ADMIN), HANDLER));

    mvc.perform(get("/api/users"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].username").value("admin1"))
        .andExpect(jsonPath("$[0].role").value("ADMIN"))
        .andExpect(jsonPath("$[1].displayName").value("Casey Handler"));
  }
}
