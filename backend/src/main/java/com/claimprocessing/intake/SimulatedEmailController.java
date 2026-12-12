package com.claimprocessing.intake;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/**
 * DEC-9: stands in for a mailbox adapter in the demo. Only exists with the {@code demo} profile and
 * builds exactly what a real IMAP adapter would hand to {@link RequestIntakeService}.
 */
@Profile("demo")
@RestController
public class SimulatedEmailController {

  private final RequestIntakeService intake;

  public SimulatedEmailController(RequestIntakeService intake) {
    this.intake = intake;
  }

  @PostMapping(path = "/api/dev/simulated-email", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  public ResponseEntity<IntakeResult> receive(
      @RequestParam("from") String from,
      @RequestParam("messageId") String messageId,
      @RequestParam(value = "subject", required = false) String subject,
      @RequestParam(value = "body", required = false) String body,
      @RequestParam(value = "attachments", required = false) List<MultipartFile> attachments) throws IOException {
    var docs = new ArrayList<IncomingDocument>();
    if (attachments != null) {
      for (MultipartFile f : attachments) {
        if (!f.isEmpty()) {
          docs.add(new IncomingDocument(f.getOriginalFilename(), f.getContentType(), f.getBytes()));
        }
      }
    }
    var result = intake.ingest(IncomingRequest.email(from, subject, messageId, body, docs));
    // R-1.3: a re-delivered email is not an error; it answers with the existing request.
    return ResponseEntity.status(result.duplicate() ? HttpStatus.OK : HttpStatus.CREATED).body(result);
  }
}
