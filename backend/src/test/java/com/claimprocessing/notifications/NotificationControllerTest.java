package com.claimprocessing.notifications;

import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.claimprocessing.actas.ActAsConfig;
import com.claimprocessing.actas.AppUsers;
import com.claimprocessing.actas.CurrentUser;
import com.claimprocessing.actas.CurrentUser.Role;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** GET /api/notifications?afterId= for the polling UI (R-4, DEC-6). */
@WebMvcTest(controllers = NotificationController.class)
@Import(ActAsConfig.class)
class NotificationControllerTest {

  @Autowired MockMvc mvc;
  @MockitoBean NotificationService notifications;
  @MockitoBean AppUsers users;

  @BeforeEach
  void knownUser() {
    when(users.find("handler1")).thenReturn(Optional.of(new CurrentUser("handler1", "Casey Handler", Role.HANDLER)));
  }

  @Test
  @DisplayName("R-4: polling returns the acting user's notifications after afterId")
  void pollsForActingUser() throws Exception {
    when(notifications.after("handler1", 7L)).thenReturn(List.of(
        new Notification(8, "handler1", "TASK_ASSIGNED", "42", 900L, "Assigned to you", Instant.now(), null)));

    mvc.perform(get("/api/notifications").param("afterId", "7").header("X-User", "handler1"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].id").value(8))
        .andExpect(jsonPath("$[0].type").value("TASK_ASSIGNED"))
        .andExpect(jsonPath("$[0].taskKey").value(900))
        .andExpect(jsonPath("$[0].message").value("Assigned to you"));
    verify(notifications).after("handler1", 7L);
  }

  @Test
  @DisplayName("R-4: afterId defaults to 0, so the first poll returns everything")
  void afterIdDefaultsToZero() throws Exception {
    mvc.perform(get("/api/notifications").header("X-User", "handler1")).andExpect(status().isOk());
    verify(notifications).after("handler1", 0L);
  }

  @Test
  @DisplayName("U-1: polling without X-User is a 401")
  void requiresActingUser() throws Exception {
    mvc.perform(get("/api/notifications")).andExpect(status().isUnauthorized());
    verify(notifications, never()).after(anyString(), anyLong());
  }

  @DisplayName("U-1: an unknown or inactive X-User is a 401")
  @Test
  void rejectsUnknownUser() throws Exception {
    when(users.find("ghost")).thenReturn(Optional.empty());

    mvc.perform(get("/api/notifications").header("X-User", "ghost")).andExpect(status().isUnauthorized());
    verify(notifications, never()).after(anyString(), anyLong());
  }
}
