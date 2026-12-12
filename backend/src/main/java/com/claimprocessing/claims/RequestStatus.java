package com.claimprocessing.claims;

/** Lifecycle of a claim request; mirrors the claim_request.status check constraint. */
public enum RequestStatus {
  RECEIVED,
  TRIAGE,
  IN_VERIFICATION,
  AWAITING_APPROVAL,
  COMPLETED,
  REJECTED,
  CANCELLED
}
