package com.claimprocessing.intake;

import com.claimprocessing.claims.Channel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * What every intake channel hands to {@link RequestIntakeService#ingest}. A real IMAP adapter would
 * build the same object as the simulated-email endpoint (DEC-9).
 */
public record IncomingRequest(
    Channel channel, String sender, String subject, String sourceMessageId, List<IncomingDocument> documents) {

  static final String EMAIL_BODY_FILENAME = "email-body.txt";

  public static IncomingRequest upload(String uploadedBy, List<IncomingDocument> files) {
    return new IncomingRequest(Channel.UPLOAD, uploadedBy, null, null, List.copyOf(files));
  }

  public static IncomingRequest email(
      String from, String subject, String messageId, String body, List<IncomingDocument> attachments) {
    var docs = new ArrayList<IncomingDocument>();
    if (body != null && !body.isBlank()) {
      docs.add(new IncomingDocument(EMAIL_BODY_FILENAME, "text/plain", body.getBytes(StandardCharsets.UTF_8)));
    }
    docs.addAll(attachments);
    return new IncomingRequest(Channel.EMAIL, from, subject, messageId, List.copyOf(docs));
  }
}
