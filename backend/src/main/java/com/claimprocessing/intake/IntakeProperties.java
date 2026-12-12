package com.claimprocessing.intake;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Process start variables (R-7, R-7.1), as ISO-8601 durations. */
@Component
public class IntakeProperties {

  private final String triageSla;
  private final String outcomeSla;

  public IntakeProperties(
      @Value("${claims.triage-sla:PT4H}") String triageSla,
      @Value("${claims.outcome-sla:PT4H}") String outcomeSla) {
    this.triageSla = triageSla;
    this.outcomeSla = outcomeSla;
  }

  public String triageSla() {
    return triageSla;
  }

  public String outcomeSla() {
    return outcomeSla;
  }
}
