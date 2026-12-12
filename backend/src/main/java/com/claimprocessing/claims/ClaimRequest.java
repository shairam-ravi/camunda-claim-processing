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
import java.time.Instant;

/** Aggregate root: one incoming email or upload (PLAN "Data", DEC-11). */
@Entity
@Table(name = "claim_request")
public class ClaimRequest {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "reference_no", nullable = false, unique = true, length = 32)
  private String referenceNo;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 16)
  private Channel channel;

  @Column(nullable = false, length = 256)
  private String sender;

  @Column(length = 512)
  private String subject;

  @Column(name = "source_message_id", unique = true, length = 512)
  private String sourceMessageId;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, length = 24)
  private RequestStatus status;

  @Column(name = "needs_review", nullable = false)
  private boolean needsReview;

  @Column(name = "process_instance_key")
  private Long processInstanceKey;

  @Column(name = "triaged_by", length = 64)
  private String triagedBy;

  @Column(name = "approved_count")
  private Integer approvedCount;

  @Column(name = "rejected_count")
  private Integer rejectedCount;

  @Column(name = "received_at", nullable = false)
  private Instant receivedAt;

  @Column(name = "updated_at", nullable = false)
  private Instant updatedAt;

  protected ClaimRequest() {}

  public ClaimRequest(
      String referenceNo, Channel channel, String sender, String subject, String sourceMessageId) {
    this.referenceNo = referenceNo;
    this.channel = channel;
    this.sender = sender;
    this.subject = subject;
    this.sourceMessageId = sourceMessageId;
    this.status = RequestStatus.RECEIVED;
    this.receivedAt = Instant.now();
    this.updatedAt = this.receivedAt;
  }

  @PreUpdate
  void touch() {
    updatedAt = Instant.now();
  }

  /** Its process has started (R-1.4). The move to TRIAGE goes through {@link RequestStatusService}. */
  public void processStarted(long processInstanceKey, boolean needsReview) {
    this.processInstanceKey = processInstanceKey;
    this.needsReview = needsReview;
  }

  /** Package-private: only {@link RequestStatusService} changes status, so every change is audited (O-1). */
  void applyStatus(RequestStatus status) {
    this.status = status;
  }

  public void setTriagedBy(String triagedBy) {
    this.triagedBy = triagedBy;
  }

  public void setCounts(int approved, int rejected) {
    this.approvedCount = approved;
    this.rejectedCount = rejected;
  }

  public Long getId() { return id; }
  public String getReferenceNo() { return referenceNo; }
  public Channel getChannel() { return channel; }
  public String getSender() { return sender; }
  public String getSubject() { return subject; }
  public String getSourceMessageId() { return sourceMessageId; }
  public RequestStatus getStatus() { return status; }
  public boolean isNeedsReview() { return needsReview; }
  public Long getProcessInstanceKey() { return processInstanceKey; }
  public String getTriagedBy() { return triagedBy; }
  public Integer getApprovedCount() { return approvedCount; }
  public Integer getRejectedCount() { return rejectedCount; }
  public Instant getReceivedAt() { return receivedAt; }
  public Instant getUpdatedAt() { return updatedAt; }
}
