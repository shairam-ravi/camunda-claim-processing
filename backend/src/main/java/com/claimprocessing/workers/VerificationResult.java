package com.claimprocessing.workers;

/**
 * One element of {@code verificationResults}: what a claim-verification child returned (DEC-3).
 * {@code claimId} is a string so numeric and string process values both bind.
 */
public record VerificationResult(String claimId, String decision, String reason, String decidedBy) {}
