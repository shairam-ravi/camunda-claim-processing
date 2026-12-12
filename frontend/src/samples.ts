// Attachment for "Simulate incoming email": the same claims as samples/three-claims.csv, so a
// simulated email after uploading that file shows duplicate-claim flags (R-1.3).
export const SAMPLE_EMAIL_CSV = `claim_number,claim_type,claimant_name,claimant_ref,amount,currency,incident_date,description,policy_no
CN-1001,INSURANCE,Ann Lee,CUST-001,800.00,EUR,2026-12-01,Cracked windscreen,P-555
CN-1002,EXPENSE,Bo Chen,EMP-042,45.50,EUR,2026-12-08,Taxi to client site,
CN-1003,GENERIC,Cy Diaz,CUST-003,5000.00,EUR,2026-11-20,Damaged equipment,
`;
