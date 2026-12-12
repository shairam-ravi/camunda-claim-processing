package com.claimprocessing.intake;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** R-1, R-1.1, R-1.2: CSV is the only MVP format; one row = one generic claim. */
class CsvClaimParserTest {

  private final CsvClaimParser parser = new CsvClaimParser();

  private static byte[] csv(String s) {
    return s.getBytes(StandardCharsets.UTF_8);
  }

  @Test
  @DisplayName("R-1.1: parses core fields; extra columns become attributes")
  void parsesRowsWithAttributes() {
    var result =
        parser.parse(
            csv(
                """
                claim_number,claim_type,claimant_name,claimant_ref,amount,currency,incident_date,description,policy_no
                CN-1,INSURANCE,Ann Lee,CUST-9,800.50,eur,2026-11-30,Cracked windscreen,P-123
                CN-2,EXPENSE,Bo Chen,,45,EUR,,Taxi,
                """));

    assertThat(result.unparseable()).isFalse();
    assertThat(result.errors()).isEmpty();
    assertThat(result.claims()).hasSize(2);

    var first = result.claims().get(0);
    assertThat(first.claimNumber()).isEqualTo("CN-1");
    assertThat(first.claimType()).isEqualTo("INSURANCE");
    assertThat(first.claimantName()).isEqualTo("Ann Lee");
    assertThat(first.claimantRef()).isEqualTo("CUST-9");
    assertThat(first.amount()).isEqualByComparingTo(new BigDecimal("800.50"));
    assertThat(first.currency()).isEqualTo("EUR");
    assertThat(first.incidentDate()).isEqualTo(LocalDate.of(2026, 11, 30));
    assertThat(first.description()).isEqualTo("Cracked windscreen");
    assertThat(first.attributes()).containsEntry("policy_no", "P-123");

    var second = result.claims().get(1);
    assertThat(second.claimantRef()).isNull();
    assertThat(second.incidentDate()).isNull();
    assertThat(second.attributes()).isEmpty(); // blank extra values are dropped
  }

  @Test
  @DisplayName("Headers are matched case- and whitespace-insensitively; quoted commas survive")
  void lenientHeadersAndQuotes() {
    var result =
        parser.parse(
            csv(
                """
                 Claim Number , CLAIM_TYPE ,Claimant Name,Amount,Currency,Description
                CN-1,generic,"Lee, Ann",10,USD,"Lunch, team"
                """));

    assertThat(result.claims()).singleElement().satisfies(c -> {
      assertThat(c.claimType()).isEqualTo("GENERIC");
      assertThat(c.claimantName()).isEqualTo("Lee, Ann");
      assertThat(c.description()).isEqualTo("Lunch, team");
    });
  }

  @Test
  @DisplayName("R-1.2: a missing required column makes the file unparseable")
  void missingRequiredColumn() {
    var result = parser.parse(csv("claim_number,claimant_name\nCN-1,Ann\n"));

    assertThat(result.unparseable()).isTrue();
    assertThat(result.claims()).isEmpty();
    assertThat(result.errors()).anyMatch(e -> e.contains("amount"));
  }

  @Test
  @DisplayName("R-1.2: invalid rows are skipped and reported; valid rows are kept")
  void invalidRowsReported() {
    var result =
        parser.parse(
            csv(
                """
                claim_number,claim_type,claimant_name,amount,currency
                CN-1,GENERIC,Ann,ten,EUR
                CN-2,GENERIC,Bo,20,EUR
                ,GENERIC,Cy,5,EUR
                CN-4,GENERIC,Di,-1,EUR
                CN-5,GENERIC,Ed,5,EURO
                """));

    assertThat(result.unparseable()).isFalse();
    assertThat(result.claims()).extracting(ParsedClaim::claimNumber).containsExactly("CN-2");
    assertThat(result.errors()).hasSize(4).allMatch(e -> e.startsWith("Row "));
  }

  @Test
  @DisplayName("R-1.2: values that don't fit their column are row errors, not a failed upload")
  void oversizedValuesAreRowErrors() {
    String longType = "T".repeat(33);
    var result = parser.parse(csv(
        "claim_number,claim_type,claimant_name,claimant_ref,amount,currency\n"
            + "N".repeat(65) + ",GENERIC,Ann,,1,EUR\n"
            + "CN-2," + longType + ",Bo,,1,EUR\n"
            + "CN-3,GENERIC," + "x".repeat(257) + ",,1,EUR\n"
            + "CN-4,GENERIC,Cy," + "r".repeat(129) + ",1,EUR\n"
            + "CN-5,GENERIC,Di,,1000000000000,EUR\n"
            + "CN-6,GENERIC,Ed,,1.005,EUR\n"
            + "CN-7,GENERIC,Fay,,999999999999.99,EUR\n"));

    assertThat(result.claims()).extracting(ParsedClaim::claimNumber).containsExactly("CN-7");
    assertThat(result.errors()).containsExactly(
        "Row 2: claim_number is longer than 64 characters",
        "Row 3: claim_type is longer than 32 characters",
        "Row 4: claimant_name is longer than 256 characters",
        "Row 5: claimant_ref is longer than 128 characters",
        "Row 6: amount is too large",
        "Row 7: amount has more than 2 decimal places");
  }

  @Test
  @DisplayName("R-1.2: a header-only or empty file yields zero claims")
  void emptyFiles() {
    assertThat(parser.parse(csv("claim_number,claim_type,claimant_name,amount,currency\n")).claims()).isEmpty();
    assertThat(parser.parse(new byte[0]).unparseable()).isTrue();
  }

  @Test
  @DisplayName("R-1.2: binary content is unparseable, not an exception")
  void binaryContent() {
    var result = parser.parse(new byte[] {(byte) 0x89, 'P', 'N', 'G', 0, 0, 0x1a, (byte) 0xff});

    assertThat(result.unparseable()).isTrue();
    assertThat(result.claims()).isEmpty();
  }

  @Test
  @DisplayName("A blank claim type defaults to GENERIC")
  void blankTypeIsGeneric() {
    var result = parser.parse(csv("claim_number,claim_type,claimant_name,amount,currency\nCN-1,,Ann,1,EUR\n"));

    assertThat(result.claims()).singleElement().extracting(ParsedClaim::claimType).isEqualTo("GENERIC");
  }
}
