#!/bin/bash
# Runs once on an empty volume (docker-entrypoint-initdb.d). Two databases, two owners (DEC-2).
# Passwords come from the environment (infra/.env via docker-compose.yml), never from this file.
set -euo pipefail

: "${CAMUNDA_DB_PASSWORD:?set CAMUNDA_DB_PASSWORD in infra/.env}"
: "${CLAIMS_DB_PASSWORD:?set CLAIMS_DB_PASSWORD in infra/.env}"

# psql substitutes :'var' as a quoted literal, so the passwords need no escaping here.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "${POSTGRES_DB:-$POSTGRES_USER}" \
  -v camunda_pw="$CAMUNDA_DB_PASSWORD" -v claims_pw="$CLAIMS_DB_PASSWORD" <<'EOSQL'
CREATE USER camunda WITH PASSWORD :'camunda_pw';
CREATE DATABASE camunda_secondary OWNER camunda;

CREATE USER claims WITH PASSWORD :'claims_pw';
CREATE DATABASE claims OWNER claims;
EOSQL
