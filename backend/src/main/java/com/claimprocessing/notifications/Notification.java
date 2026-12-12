package com.claimprocessing.notifications;

import java.time.Instant;

/** One in-app notification row (R-4), as returned by the polling endpoint. */
public record Notification(
    long id, String recipient, String type, String ref, Long taskKey, String message, Instant createdAt,
    Instant readAt) {}
