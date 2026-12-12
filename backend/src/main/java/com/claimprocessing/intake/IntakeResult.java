package com.claimprocessing.intake;

import java.util.List;

/** Response of {@link RequestIntakeService#ingest}; also the REST response body. */
public record IntakeResult(
    String referenceNo,
    boolean duplicate,
    int claimCount,
    boolean needsReview,
    int duplicateClaims,
    List<String> problems) {}
