package com.claimprocessing.claims;

import java.time.Instant;
import java.util.Collection;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ClaimRequestRepository extends JpaRepository<ClaimRequest, Long> {

  Optional<ClaimRequest> findByReferenceNo(String referenceNo);

  /**
   * Targeted status change, safe when parallel multi-instance jobs race on the same request: no
   * read-modify-write of the whole row. Returns the number of rows changed.
   */
  @Modifying(flushAutomatically = true, clearAutomatically = true)
  @Query("update ClaimRequest r set r.status = :to, r.updatedAt = :now"
      + " where r.referenceNo = :ref and r.status in :from")
  int moveStatus(@Param("ref") String referenceNo, @Param("from") Collection<RequestStatus> from,
      @Param("to") RequestStatus to, @Param("now") Instant now);

  Optional<ClaimRequest> findBySourceMessageId(String sourceMessageId);
}
