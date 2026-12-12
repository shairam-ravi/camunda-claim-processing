package com.claimprocessing.intake;

import java.io.IOException;
import java.io.StringReader;
import java.math.BigDecimal;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVParser;
import org.apache.commons.csv.CSVRecord;
import org.springframework.stereotype.Component;

/**
 * Parses the MVP CSV format (R-1, R-1.1). Never throws on bad input: unreadable files and bad rows
 * are reported so the request can still reach triage flagged for review (R-1.2).
 */
@Component
public class CsvClaimParser {

  static final String CLAIM_NUMBER = "claim_number";
  static final String CLAIM_TYPE = "claim_type";
  static final String CLAIMANT_NAME = "claimant_name";
  static final String CLAIMANT_REF = "claimant_ref";
  static final String AMOUNT = "amount";
  static final String CURRENCY = "currency";
  static final String INCIDENT_DATE = "incident_date";
  static final String DESCRIPTION = "description";

  static final List<String> REQUIRED = List.of(CLAIM_NUMBER, CLAIMANT_NAME, AMOUNT, CURRENCY);
  static final Set<String> CORE =
      Set.of(CLAIM_NUMBER, CLAIM_TYPE, CLAIMANT_NAME, CLAIMANT_REF, AMOUNT, CURRENCY, INCIDENT_DATE, DESCRIPTION);
  static final String DEFAULT_TYPE = "GENERIC";

  private static final Pattern CURRENCY_CODE = Pattern.compile("[A-Z]{3}");

  /** Column sizes in V1__init.sql: a longer value would fail the whole insert. */
  static final Map<String, Integer> MAX_LENGTH =
      Map.of(CLAIM_NUMBER, 64, CLAIM_TYPE, 32, CLAIMANT_NAME, 256, CLAIMANT_REF, 128);

  /** amount is numeric(14,2): below 10^12, at most 2 decimals (Postgres would round, not reject). */
  static final int AMOUNT_SCALE = 2;
  static final BigDecimal AMOUNT_LIMIT = new BigDecimal("1000000000000");

  public ParseResult parse(byte[] content) {
    String text;
    try {
      text = StandardCharsets.UTF_8.newDecoder()
          .onMalformedInput(CodingErrorAction.REPORT)
          .onUnmappableCharacter(CodingErrorAction.REPORT)
          .decode(ByteBuffer.wrap(content))
          .toString();
    } catch (CharacterCodingException e) {
      return ParseResult.unparseable("File is not UTF-8 text");
    }
    if (text.startsWith("﻿")) {
      text = text.substring(1); // Excel's UTF-8 BOM
    }
    if (text.isBlank()) {
      return ParseResult.unparseable("File is empty");
    }
    if (text.chars().anyMatch(c -> c == 0)) {
      return ParseResult.unparseable("File is binary, not CSV");
    }

    var format = CSVFormat.DEFAULT.builder()
        .setHeader()
        .setSkipHeaderRecord(true)
        .setIgnoreEmptyLines(true)
        .setTrim(true)
        .get();
    try (CSVParser csv = CSVParser.parse(new StringReader(text), format)) {
      Map<String, String> columns = new LinkedHashMap<>(); // normalised -> original header
      for (String header : csv.getHeaderNames()) {
        columns.put(normalise(header), header);
      }
      var missing = REQUIRED.stream().filter(r -> !columns.containsKey(r)).toList();
      if (!missing.isEmpty()) {
        return ParseResult.unparseable("Missing required column(s): " + String.join(", ", missing));
      }

      var claims = new ArrayList<ParsedClaim>();
      var errors = new ArrayList<String>();
      for (CSVRecord row : csv) {
        long rowNo = row.getRecordNumber() + 1; // +1 for the header line
        try {
          claims.add(toClaim(row, columns));
        } catch (IllegalArgumentException e) {
          errors.add("Row " + rowNo + ": " + e.getMessage());
        }
      }
      return new ParseResult(List.copyOf(claims), List.copyOf(errors), false);
    } catch (IOException | IllegalArgumentException | IllegalStateException e) {
      return ParseResult.unparseable("Not a readable CSV file: " + e.getMessage());
    }
  }

  private ParsedClaim toClaim(CSVRecord row, Map<String, String> columns) {
    String claimNumber = fits(CLAIM_NUMBER, required(row, columns, CLAIM_NUMBER));
    String claimantName = fits(CLAIMANT_NAME, required(row, columns, CLAIMANT_NAME));

    BigDecimal amount;
    try {
      amount = new BigDecimal(required(row, columns, AMOUNT));
    } catch (NumberFormatException e) {
      throw new IllegalArgumentException("amount is not a number");
    }
    if (amount.signum() < 0) {
      throw new IllegalArgumentException("amount must not be negative");
    }
    if (amount.stripTrailingZeros().scale() > AMOUNT_SCALE) {
      throw new IllegalArgumentException("amount has more than " + AMOUNT_SCALE + " decimal places");
    }
    if (amount.compareTo(AMOUNT_LIMIT) >= 0) {
      throw new IllegalArgumentException("amount is too large");
    }

    String currency = required(row, columns, CURRENCY).toUpperCase(Locale.ROOT);
    if (!CURRENCY_CODE.matcher(currency).matches()) {
      throw new IllegalArgumentException("currency must be a 3-letter ISO code");
    }

    LocalDate incidentDate = null;
    String date = optional(row, columns, INCIDENT_DATE);
    if (date != null) {
      try {
        incidentDate = LocalDate.parse(date);
      } catch (DateTimeParseException e) {
        throw new IllegalArgumentException("incident_date must be YYYY-MM-DD");
      }
    }

    String type = fits(CLAIM_TYPE, optional(row, columns, CLAIM_TYPE));
    String claimantRef = fits(CLAIMANT_REF, optional(row, columns, CLAIMANT_REF));
    var attributes = new LinkedHashMap<String, String>();
    for (var column : columns.entrySet()) {
      if (!CORE.contains(column.getKey())) {
        String value = value(row, column.getValue());
        if (value != null) {
          attributes.put(column.getKey(), value);
        }
      }
    }

    return new ParsedClaim(
        claimNumber,
        type == null ? DEFAULT_TYPE : type.toUpperCase(Locale.ROOT),
        claimantName,
        claimantRef,
        amount,
        currency,
        incidentDate,
        optional(row, columns, DESCRIPTION),
        Map.copyOf(attributes));
  }

  /** A value longer than its column is a row error, not a database failure (R-1.2). */
  private static String fits(String name, String value) {
    Integer max = MAX_LENGTH.get(name);
    if (value != null && max != null && value.length() > max) {
      throw new IllegalArgumentException(name + " is longer than " + max + " characters");
    }
    return value;
  }

  private static String required(CSVRecord row, Map<String, String> columns, String name) {
    String v = optional(row, columns, name);
    if (v == null) {
      throw new IllegalArgumentException(name + " is required");
    }
    return v;
  }

  private static String optional(CSVRecord row, Map<String, String> columns, String name) {
    String header = columns.get(name);
    return header == null ? null : value(row, header);
  }

  private static String value(CSVRecord row, String header) {
    if (!row.isMapped(header) || !row.isSet(header)) {
      return null;
    }
    String v = row.get(header).trim();
    return v.isEmpty() ? null : v;
  }

  /** " Claim Number " -> "claim_number". */
  static String normalise(String header) {
    return header.trim().toLowerCase(Locale.ROOT).replaceAll("[\\s-]+", "_");
  }
}
