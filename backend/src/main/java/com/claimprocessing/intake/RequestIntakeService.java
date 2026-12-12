package com.claimprocessing.intake;

import com.claimprocessing.claims.Channel;
import com.claimprocessing.claims.Claim;
import com.claimprocessing.claims.ClaimRepository;
import com.claimprocessing.claims.ClaimRequest;
import com.claimprocessing.claims.ClaimRequestRepository;
import com.claimprocessing.claims.RequestDocument;
import com.claimprocessing.claims.RequestDocumentRepository;
import com.claimprocessing.claims.RequestStatus;
import com.claimprocessing.claims.RequestStatusService;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The single intake path for every channel (R-1, DEC-9). Saves the request, its documents and
 * claims, then starts the process, all in one transaction (R-1.4, DEC-8).
 */
@Service
public class RequestIntakeService {

  private static final Logger log = LoggerFactory.getLogger(RequestIntakeService.class);
  private static final DateTimeFormatter DAY = DateTimeFormatter.BASIC_ISO_DATE;
  private static final String REF_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

  // Column sizes in V1__init.sql.
  static final int MAX_SENDER = 256;
  static final int MAX_SUBJECT = 512;
  static final int MAX_MESSAGE_ID = 512;
  static final int MAX_FILENAME = 512;
  static final int MAX_CONTENT_TYPE = 128;

  private final ClaimRequestRepository requests;
  private final ClaimRepository claims;
  private final RequestDocumentRepository documents;
  private final CsvClaimParser parser;
  private final ProcessStarter processStarter;
  private final IntakeProperties properties;
  private final RequestStatusService statuses;
  private final SecureRandom random = new SecureRandom();

  public RequestIntakeService(
      ClaimRequestRepository requests,
      ClaimRepository claims,
      RequestDocumentRepository documents,
      CsvClaimParser parser,
      ProcessStarter processStarter,
      IntakeProperties properties,
      RequestStatusService statuses) {
    this.statuses = statuses;
    this.requests = requests;
    this.claims = claims;
    this.documents = documents;
    this.parser = parser;
    this.processStarter = processStarter;
    this.properties = properties;
  }

  @Transactional
  public IntakeResult ingest(IncomingRequest incoming) {
    Optional<IntakeResult> duplicate = findDuplicateEmail(incoming);
    if (duplicate.isPresent()) {
      return duplicate.get();
    }

    String sender = shorten(incoming.sender(), MAX_SENDER);
    var request = requests.save(new ClaimRequest(
        newReferenceNo(), incoming.channel(), sender, shorten(incoming.subject(), MAX_SUBJECT),
        storedMessageId(incoming.sourceMessageId())));
    statuses.received(request, sender);

    for (IncomingDocument doc : incoming.documents()) {
      documents.save(new RequestDocument(request.getId(), shorten(doc.filename(), MAX_FILENAME),
          shorten(doc.contentType(), MAX_CONTENT_TYPE), doc.content(), sha256(doc.content())));
    }

    var problems = new ArrayList<String>();
    var parsed = new ArrayList<ParsedClaim>();
    List<IncomingDocument> csvFiles = incoming.documents().stream().filter(IncomingDocument::isCsv).toList();
    if (csvFiles.isEmpty()) {
      problems.add("No CSV file found");
    }
    for (IncomingDocument csv : csvFiles) {
      ParseResult result = parser.parse(csv.content());
      result.errors().forEach(e -> problems.add(csv.filename() + ": " + e));
      parsed.addAll(result.claims());
    }

    int duplicateClaims = 0;
    Map<List<String>, Long> seenInThisRequest = new HashMap<>(); // (claim number, claimant ref) -> claim id
    for (ParsedClaim p : parsed) {
      var claim = new Claim(request.getId(), p.claimNumber(), p.claimType(), p.claimantName(), p.claimantRef(),
          p.amount(), p.currency(), p.incidentDate(), p.description(), p.attributes());
      List<String> identity = Arrays.asList(p.claimNumber(), p.claimantRef());
      Optional<Long> earlier = Optional.ofNullable(seenInThisRequest.get(identity))
          .or(() -> earlierRequestClaim(p, request.getId()));
      if (earlier.isPresent()) {
        claim.markDuplicateOf(earlier.get());
        duplicateClaims++;
      }
      long id = claims.save(claim).getId();
      seenInThisRequest.putIfAbsent(identity, id);
    }

    boolean needsReview = parsed.isEmpty() || !problems.isEmpty();
    long key = processStarter.startClaimRequest(request.getReferenceNo(), Map.of(
        "requestId", request.getReferenceNo(),
        "triageSla", properties.triageSla(),
        "outcomeSla", properties.outcomeSla()));
    request.processStarted(key, needsReview);
    statuses.change(request, RequestStatus.TRIAGE, RequestStatusService.SYSTEM, null);

    log.info("Request {} via {}: {} claim(s), needsReview={}, process {}",
        request.getReferenceNo(), incoming.channel(), parsed.size(), needsReview, key);
    return new IntakeResult(request.getReferenceNo(), false, parsed.size(), needsReview, duplicateClaims, List.copyOf(problems));
  }

  /** R-1.3: the earliest claim with the same number and claimant reference in an earlier request. */
  private Optional<Long> earlierRequestClaim(ParsedClaim p, long requestId) {
    Optional<Claim> earlier = p.claimantRef() == null
        ? claims.findFirstByClaimNumberAndClaimantRefIsNullAndRequestIdNotOrderByIdAsc(p.claimNumber(), requestId)
        : claims.findFirstByClaimNumberAndClaimantRefAndRequestIdNotOrderByIdAsc(p.claimNumber(), p.claimantRef(), requestId);
    return earlier.map(Claim::getId);
  }

  /** Cuts a header value to its column size (R-1.2: a long header must not fail the intake). */
  static String shorten(String value, int max) {
    return value == null || value.length() <= max ? value : value.substring(0, max);
  }

  /**
   * A Message-ID too long for its column is stored as its SHA-256, so it still identifies the
   * email: cutting it could make two different emails look like duplicates.
   */
  static String storedMessageId(String messageId) {
    return messageId == null || messageId.length() <= MAX_MESSAGE_ID
        ? messageId
        : "sha256:" + sha256(messageId.getBytes(StandardCharsets.UTF_8));
  }

  /** R-1.3: the same email (Message-ID) is answered with the existing request, nothing new is created. */
  private Optional<IntakeResult> findDuplicateEmail(IncomingRequest incoming) {
    if (incoming.channel() != Channel.EMAIL || incoming.sourceMessageId() == null) {
      return Optional.empty();
    }
    return requests.findBySourceMessageId(storedMessageId(incoming.sourceMessageId())).map(existing -> {
      log.info("Duplicate email {} ignored; already request {}", incoming.sourceMessageId(), existing.getReferenceNo());
      return new IntakeResult(existing.getReferenceNo(), true, (int) claims.countByRequestId(existing.getId()),
          existing.isNeedsReview(), 0, List.of());
    });
  }

  /** REQ-yyyyMMdd-XXXXXX (UTC date, 6 unambiguous characters). */
  private String newReferenceNo() {
    var sb = new StringBuilder("REQ-").append(LocalDate.now(ZoneOffset.UTC).format(DAY)).append('-');
    for (int i = 0; i < 6; i++) {
      sb.append(REF_ALPHABET.charAt(random.nextInt(REF_ALPHABET.length())));
    }
    return sb.toString();
  }

  private static String sha256(byte[] content) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }
}
