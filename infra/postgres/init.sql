-- Runs once on an empty volume. Two databases, two owners (DEC-2). Local demo credentials only.
CREATE USER camunda WITH PASSWORD 'REDACTED';
CREATE DATABASE camunda_secondary OWNER camunda;

CREATE USER claims WITH PASSWORD 'REDACTED';
CREATE DATABASE claims OWNER claims;
