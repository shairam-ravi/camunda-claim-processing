package com.claimprocessing.claims;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ClaimRepository extends JpaRepository<Claim, Long> {

  List<Claim> findByRequestIdOrderById(Long requestId);

  long countByRequestId(Long requestId);

  /** R-1.3: earliest earlier claim with the same number and claimant reference. */
  Optional<Claim> findFirstByClaimNumberAndClaimantRefAndRequestIdNotOrderByIdAsc(
      String claimNumber, String claimantRef, Long requestId);

  /** R-1.3 when the claimant reference is missing: match on number with no reference. */
  Optional<Claim> findFirstByClaimNumberAndClaimantRefIsNullAndRequestIdNotOrderByIdAsc(
      String claimNumber, Long requestId);
}
