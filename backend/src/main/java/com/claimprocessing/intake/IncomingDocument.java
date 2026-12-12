package com.claimprocessing.intake;

import java.util.Locale;

/** A file attached to an incoming request: an upload, an email attachment, or the email body. */
public record IncomingDocument(String filename, String contentType, byte[] content) {

  public boolean isCsv() {
    return (filename != null && filename.toLowerCase(Locale.ROOT).endsWith(".csv"))
        || "text/csv".equalsIgnoreCase(contentType);
  }
}
