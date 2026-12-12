package com.claimprocessing.claims;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import org.hibernate.annotations.DynamicUpdate;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/**
 * One generic claim inside a request (R-1.1). Business data stays here, never in Camunda (D-4).
 *
 * <p>{@code @DynamicUpdate}: an update writes only the columns that changed. {@code sla_breached}
 * is set by its own statement from the SLA worker, and a transaction that loaded the claim before
 * that must not write the old value back (R-7).
 */
@Entity
@DynamicUpdate
@Table(name = "claim")
public class Claim {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "request_id", nullable = false)
  private Long requestId;

  @Column(name = "claim_number", nullable = false, length = 64)
  private String claimNumber;

  @Column(name = "claim_type", nullable = false, length = 32)
  private String claimType;

  @Column(name = "claimant_name", nullable = false, length = 256)
  private String claimantName;

  @Column(name = "claimant_ref", length = 128)
  private String claimantRef;

  @Column(nullable = false, precision = 14, scale = 2)
  private BigDecimal amount;

  @JdbcTypeCode(SqlTypes.CHAR)
  @Column(nullable = false, length = 3)
  private String currency;

  @Column(name = "incident_date")
  private LocalDate incidentDate;

  @Column(columnDefinition = "text")
  private String description;

  @JdbcTypeCode(SqlTypes.JSON)
  @Column(nullable = false, columnDefinition = "jsonb")
  private Map<String, Object> attributes = new HashMap<>();

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 24)
  private ClaimStatus status;

  @Column(name = "duplicate_of")
  private Long duplicateOf;

  @Column(name = "routing_mode", length = 16)
  private String routingMode;

  @Column(length = 64)
  private String assignee;

  @Column(name = "assigned_by", length = 64)
  private String assignedBy;

  @Column(name = "sla_breached", nullable = false)
  private boolean slaBreached;

  @Column(length = 16)
  private String decision;

  @Column(name = "decision_reason", length = 1000)
  private String decisionReason;

  @Column(name = "decided_by", length = 64)
  private String decidedBy;

  @Column(name = "decided_at")
  private Instant decidedAt;

  @Column(name = "created_at", nullable = false)
  private Instant createdAt;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  protected Claim() {}

  public Claim(
      Long requestId,
      String claimNumber,
      String claimType,
      String claimantName,
      String claimantRef,
      BigDecimal amount,
      String currency,
      LocalDate incidentDate,
      String description,
      Map<String, ?> attributes) {
    this.requestId = requestId;
    this.claimNumber = claimNumber;
    this.claimType = claimType;
    this.claimantName = claimantName;
    this.claimantRef = claimantRef;
    this.amount = amount;
    this.currency = currency;
    this.incidentDate = incidentDate;
    this.description = description;
    this.attributes = new HashMap<>(attributes);
    this.status = ClaimStatus.RECEIVED;
    this.createdAt = Instant.now();
    this.updatedAt = this.createdAt;
  }

  @PreUpdate
  void touch() {
    updatedAt = Instant.now();
  }

  public void markDuplicateOf(Long otherClaimId) {
    this.duplicateOf = otherClaimId;
  }

  /** R-5.3: the parent process records the decision its verification child returned (DEC-3). */
  public void recordDecision(String decision, String reason, String decidedBy, Instant decidedAt) {
    this.decision = decision;
    this.decisionReason = reason;
    this.decidedBy = decidedBy;
    this.decidedAt = decidedAt;
    this.status = ClaimStatus.DECIDED;
  }

  /** R-3.3: compensation puts the claim back exactly as it was before the decision was recorded. */
  public void restoreDecisionState(
      ClaimStatus status, String decision, String reason, String decidedBy, Instant decidedAt) {
    this.status = status;
    this.decision = decision;
    this.decisionReason = reason;
    this.decidedBy = decidedBy;
    this.decidedAt = decidedAt;
  }

  public void cancel() {
    this.status = ClaimStatus.CANCELLED;
  }

  /** R-3: the admin's routing at triage. AUTO claims have no assignee. */
  public void route(String routingMode, String assignee, String assignedBy) {
    this.routingMode = routingMode;
    this.assignee = assignee;
    this.assignedBy = assignedBy;
    this.status = ClaimStatus.ROUTED;
  }

  /** R-3: an admin hands the claim's verification to someone else, and is told of an SLA breach (R-7). */
  public void reassign(String assignee, String reassignedBy) {
    this.assignee = assignee;
    this.assignedBy = reassignedBy;
  }

  public Long getId() { return id; }
  public Long getRequestId() { return requestId; }
  public String getClaimNumber() { return claimNumber; }
  public String getClaimType() { return claimType; }
  public String getClaimantName() { return claimantName; }
  public String getClaimantRef() { return claimantRef; }
  public BigDecimal getAmount() { return amount; }
  public String getCurrency() { return currency; }
  public LocalDate getIncidentDate() { return incidentDate; }
  public String getDescription() { return description; }
  public Map<String, Object> getAttributes() { return attributes; }
  public ClaimStatus getStatus() { return status; }
  public Long getDuplicateOf() { return duplicateOf; }
  public String getRoutingMode() { return routingMode; }
  public String getAssignee() { return assignee; }
  public String getAssignedBy() { return assignedBy; }
  public boolean isSlaBreached() { return slaBreached; }
  public String getDecision() { return decision; }
  public String getDecisionReason() { return decisionReason; }
  public String getDecidedBy() { return decidedBy; }
  public Instant getDecidedAt() { return decidedAt; }
}
