package com.claimprocessing.notifications;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.contains;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

import com.claimprocessing.TestcontainersConfiguration;
import javax.sql.DataSource;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.data.jpa.test.autoconfigure.DataJpaTest;
import org.springframework.boot.jdbc.test.autoconfigure.AutoConfigureTestDatabase;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** Notification storage, logged email and polling (R-4, O-2, DEC-6). */
@DataJpaTest
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Transactional(propagation = Propagation.NOT_SUPPORTED)
@Import({TestcontainersConfiguration.class, NotificationService.class})
class NotificationServiceTest {

  @Autowired NotificationService notifications;
  @Autowired DataSource dataSource;
  @MockitoBean EmailSender email;

  JdbcTemplate jdbc;

  @BeforeEach
  void clean() {
    jdbc = new JdbcTemplate(dataSource);
    jdbc.update("delete from notification");
    jdbc.update("update app_user set active = true");
  }

  private int rows() {
    return jdbc.queryForObject("select count(*) from notification", Integer.class);
  }

  @Test
  @DisplayName("R-4: a notification is stored and emailed (logged) to the user's address")
  void storesAndEmails() {
    boolean created = notifications.notify("handler1", NotificationService.TASK_ASSIGNED, "42", 900L,
        "Assigned to you: Verify claim");

    assertThat(created).isTrue();
    var stored = notifications.after("handler1", 0);
    assertThat(stored).singleElement().satisfies(n -> {
      assertThat(n.type()).isEqualTo("TASK_ASSIGNED");
      assertThat(n.ref()).isEqualTo("42");
      assertThat(n.taskKey()).isEqualTo(900L);
      assertThat(n.message()).isEqualTo("Assigned to you: Verify claim");
      assertThat(n.readAt()).isNull();
    });
    verify(email).send(eq("handler1@example.com"), contains("Assigned to you: Verify claim"), anyString());
  }

  @Test
  @DisplayName("O-2: the same notification twice stores one row and sends one email")
  void repeatIsNoOp() {
    notifications.notify("handler1", NotificationService.TASK_ASSIGNED, "42", 900L, "Assigned to you");
    boolean again = notifications.notify("handler1", NotificationService.TASK_ASSIGNED, "42", 900L, "Assigned to you");

    assertThat(again).isFalse();
    assertThat(rows()).isEqualTo(1);
    verify(email, times(1)).send(anyString(), anyString(), anyString());
  }

  @Test
  @DisplayName("R-4, O-2: an email failure still stores the in-app notification")
  void emailFailureStillStores() {
    doThrow(new IllegalStateException("smtp down")).when(email).send(anyString(), anyString(), anyString());

    boolean created = notifications.notify("admin1", NotificationService.TASK_CREATED, "REQ-1", 901L, "New task");

    assertThat(created).isTrue();
    assertThat(rows()).isEqualTo(1);
  }

  @Test
  @DisplayName("R-4: a user missing from app_user still gets the in-app notification, without email")
  void unknownUserGetsNoEmail() {
    notifications.notify("ghost", NotificationService.TASK_ASSIGNED, "42", 902L, "Assigned to you");

    assertThat(notifications.after("ghost", 0)).hasSize(1);
    verify(email, never()).send(any(), any(), any());
  }

  @Test
  @DisplayName("R-4: the claims-admins group means every active admin")
  void adminGroupIsActiveAdmins() {
    jdbc.update("update app_user set active = false where username = 'admin2'");

    assertThat(notifications.groupMembers(NotificationService.ADMIN_GROUP)).containsExactly("admin1");
    assertThat(notifications.groupMembers("unknown-group")).isEmpty();
  }

  @Test
  @DisplayName("R-4, DEC-6: polling returns only the caller's rows after afterId, oldest first")
  void pollsAfterId() {
    notifications.notify("handler1", NotificationService.TASK_ASSIGNED, "1", 1L, "first");
    notifications.notify("handler2", NotificationService.TASK_ASSIGNED, "2", 2L, "someone else's");
    notifications.notify("handler1", NotificationService.SLA_BREACH, "1", 1L, "second");
    notifications.notify("handler1", NotificationService.TASK_ASSIGNED, "3", 3L, "third");

    var all = notifications.after("handler1", 0);
    assertThat(all).extracting(Notification::message).containsExactly("first", "second", "third");

    var newer = notifications.after("handler1", all.getFirst().id());
    assertThat(newer).extracting(Notification::message).containsExactly("second", "third");
    assertThat(notifications.after("handler1", all.getLast().id())).isEmpty();
  }
}
