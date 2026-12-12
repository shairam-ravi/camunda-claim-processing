package com.claimprocessing.intake;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Map;

/** One valid CSV row (R-1.1). Extra columns become free-form attributes. */
public record ParsedClaim(
    String claimNumber,
    String claimType,
    String claimantName,
    String claimantRef,
    BigDecimal amount,
    String currency,
    LocalDate incidentDate,
    String description,
    Map<String, String> attributes) {}
