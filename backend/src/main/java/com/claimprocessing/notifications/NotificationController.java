package com.claimprocessing.notifications;

import java.util.List;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Polling for the notification bell (R-4, DEC-6): the UI sends the highest id it has seen. The
 * acting user comes from {@code X-User} (U-1); step 7's act-as filter replaces the raw header.
 */
@RestController
@RequestMapping("/api/notifications")
public class NotificationController {

  private final NotificationService notifications;

  public NotificationController(NotificationService notifications) {
    this.notifications = notifications;
  }

  @GetMapping
  public List<Notification> poll(@RequestHeader("X-User") String user,
      @RequestParam(defaultValue = "0") long afterId) {
    return notifications.after(user, afterId);
  }
}
