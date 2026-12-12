package com.claimprocessing.notifications;

import com.claimprocessing.actas.CurrentUser;
import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Polling for the notification bell (R-4, DEC-6): the UI sends the highest id it has seen. The
 * acting user comes from {@code X-User} through act-as (U-1, DEC-5).
 */
@RestController
@RequestMapping("/api/notifications")
public class NotificationController {

  private final NotificationService notifications;

  public NotificationController(NotificationService notifications) {
    this.notifications = notifications;
  }

  @GetMapping
  public List<Notification> poll(CurrentUser user, @RequestParam(defaultValue = "0") long afterId) {
    return notifications.after(user.username(), afterId);
  }
}
