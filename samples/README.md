# Demo samples

| File | Shows |
|---|---|
| `three-claims.csv` | Happy path: 3 claims of 3 types (R-1, R-1.1). Route CN-1001 to AUTO (insurance rules approve <= 1000), CN-1002 and CN-1003 to MANUAL. |
| `unparseable.csv` | R-1.2: no required columns, so the request reaches triage flagged "needs review". |

Backend running with the `demo` profile; `X-User` is the act-as header (U-1).

```bash
# Upload (R-1)
curl -F file=@samples/three-claims.csv -H "X-User: admin1" http://localhost:8081/api/requests

# Simulated email (DEC-9). Use --form-string for text values: in -F a leading "<" means "read from file",
# which breaks Message-IDs like <demo-1@example.com>.
curl --form-string from=sender@example.com --form-string subject="Claims batch" \
     --form-string "messageId=<demo-1@example.com>" --form-string body="Please process" \
     -F attachments=@samples/three-claims.csv \
     http://localhost:8081/api/dev/simulated-email        # 201
# Same command again -> 200 with "duplicate": true (R-1.3). Its claims are also flagged as
# duplicates of the upload above (same claim number + claimant ref).
```
