package com.claimprocessing.claims;

import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ClaimRequestRepository extends JpaRepository<ClaimRequest, Long> {

  Optional<ClaimRequest> findByReferenceNo(String referenceNo);

  Optional<ClaimRequest> findBySourceMessageId(String sourceMessageId);
}
