package com.claimprocessing.intake;

import java.io.IOException;
import java.util.List;
import java.util.Locale;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

/** R-1: claim request by file upload. CSV only in the MVP. */
@RestController
@RequestMapping("/api/requests")
public class IntakeController {

  /** Upload limit per file (R-1). Multipart limits in application.yaml are set above this. */
  public static final int MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

  private final RequestIntakeService intake;

  public IntakeController(RequestIntakeService intake) {
    this.intake = intake;
  }

  @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  public ResponseEntity<IntakeResult> upload(
      @RequestParam("file") MultipartFile file,
      // U-1 act-as header (DEC-5); step 7 replaces this with the resolved current user.
      @RequestHeader(value = "X-User", required = false) String actingUser) throws IOException {
    if (file.isEmpty()) {
      throw new InvalidUploadException("The uploaded file is empty");
    }
    if (file.getSize() > MAX_UPLOAD_BYTES) {
      throw new InvalidUploadException("The file is larger than " + (MAX_UPLOAD_BYTES / 1024 / 1024) + " MB");
    }
    String name = file.getOriginalFilename() == null ? "" : file.getOriginalFilename();
    if (!name.toLowerCase(Locale.ROOT).endsWith(".csv")) {
      throw new InvalidUploadException("Only .csv files are accepted");
    }

    var doc = new IncomingDocument(name, file.getContentType(), file.getBytes());
    String sender = actingUser == null || actingUser.isBlank() ? "anonymous" : actingUser;
    var result = intake.ingest(IncomingRequest.upload(sender, List.of(doc)));
    return ResponseEntity.status(HttpStatus.CREATED).body(result);
  }
}
