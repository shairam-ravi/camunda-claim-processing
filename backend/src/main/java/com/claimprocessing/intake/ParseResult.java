package com.claimprocessing.intake;

import java.util.List;

/**
 * Outcome of parsing one file. {@code unparseable} means no rows could be read at all (R-1.2);
 * {@code errors} lists skipped rows or the reason the file was unreadable.
 */
public record ParseResult(List<ParsedClaim> claims, List<String> errors, boolean unparseable) {

  static ParseResult unparseable(String reason) {
    return new ParseResult(List.of(), List.of(reason), true);
  }
}
