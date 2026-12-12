package com.claimprocessing.claims;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RequestDocumentRepository extends JpaRepository<RequestDocument, Long> {

  List<RequestDocument> findByRequestIdOrderById(Long requestId);
}
