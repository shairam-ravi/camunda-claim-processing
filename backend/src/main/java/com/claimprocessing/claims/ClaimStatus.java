package com.claimprocessing.claims;

/** Lifecycle of a single claim; mirrors the claim.status check constraint. */
public enum ClaimStatus {
  RECEIVED,
  ROUTED,
  DECIDED,
  CANCELLED
}
