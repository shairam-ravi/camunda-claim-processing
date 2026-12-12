package com.claimprocessing.claims;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface ClaimRepository extends JpaRepository<Claim, Long> {

  List<Claim> findByRequestIdOrderById(Long requestId);

  long countByRequestId(Long requestId);

  /** R-7: a task completed late is still accepted, but the claim stays flagged as breached. */
  @Modifying
  @Transactional
  @Query("update Claim c set c.slaBreached = true where c.id = :id")
  int markSlaBreached(@Param("id") Long id);

  /** R-1.3: earliest earlier claim with the same number and claimant reference. */
  Optional<Claim> findFirstByClaimNumberAndClaimantRefAndRequestIdNotOrderByIdAsc(
      String claimNumber, String claimantRef, Long requestId);

  /** R-1.3 when the claimant reference is missing: match on number with no reference. */
  Optional<Claim> findFirstByClaimNumberAndClaimantRefIsNullAndRequestIdNotOrderByIdAsc(
      String claimNumber, Long requestId);
}
