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
import java.util.ArrayList;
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

    var request = requests.save(new ClaimRequest(
        newReferenceNo(), incoming.channel(), incoming.sender(), incoming.subject(), incoming.sourceMessageId()));
    statuses.received(request, incoming.sender());

    for (IncomingDocument doc : incoming.documents()) {
      documents.save(new RequestDocument(request.getId(), doc.filename(), doc.contentType(), doc.content(), sha256(doc.content())));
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
    for (ParsedClaim p : parsed) {
      var claim = new Claim(request.getId(), p.claimNumber(), p.claimType(), p.claimantName(), p.claimantRef(),
          p.amount(), p.currency(), p.incidentDate(), p.description(), p.attributes());
      Optional<Claim> earlier = p.claimantRef() == null
          ? claims.findFirstByClaimNumberAndClaimantRefIsNullAndRequestIdNotOrderByIdAsc(p.claimNumber(), request.getId())
          : claims.findFirstByClaimNumberAndClaimantRefAndRequestIdNotOrderByIdAsc(p.claimNumber(), p.claimantRef(), request.getId());
      if (earlier.isPresent()) {
        claim.markDuplicateOf(earlier.get().getId());
        duplicateClaims++;
      }
      claims.save(claim);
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

  /** R-1.3: the same email (Message-ID) is answered with the existing request, nothing new is created. */
  private Optional<IntakeResult> findDuplicateEmail(IncomingRequest incoming) {
    if (incoming.channel() != Channel.EMAIL || incoming.sourceMessageId() == null) {
      return Optional.empty();
    }
    return requests.findBySourceMessageId(incoming.sourceMessageId()).map(existing -> {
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
