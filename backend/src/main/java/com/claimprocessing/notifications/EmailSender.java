package com.claimprocessing.notifications;

/**
 * Outgoing email (R-4). The MVP implementation only logs ({@link LoggingEmailSender}, DEC-9); an
 * SMTP sender plugs in here in production.
 */
public interface EmailSender {

  void send(String to, String subject, String body);
}
