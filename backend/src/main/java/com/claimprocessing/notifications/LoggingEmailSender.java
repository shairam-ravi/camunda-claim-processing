package com.claimprocessing.notifications;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Writes each email to the log instead of sending it (R-4 in the MVP, DEC-9). */
@Component
public class LoggingEmailSender implements EmailSender {

  private static final Logger log = LoggerFactory.getLogger(LoggingEmailSender.class);

  @Override
  public void send(String to, String subject, String body) {
    log.info("EMAIL to={} subject=\"{}\" body=\"{}\"", to, subject, body);
  }
}
