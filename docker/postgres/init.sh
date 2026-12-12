#!/bin/sh
# Runs once, when the database volume is first created (as the postgres superuser).
# Creates the two roles the app uses and the extensions the schema needs:
#   doclens_owner  owns the tables, runs migrations
#   doclens_app    runtime role for API and worker; not the owner, so row-level security applies
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE doclens_owner LOGIN PASSWORD '${DOCLENS_OWNER_PASSWORD}';
CREATE ROLE doclens_app LOGIN PASSWORD '${DOCLENS_APP_PASSWORD}';
CREATE DATABASE doclens OWNER doclens_owner;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname doclens <<SQL
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS citext;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT ALL ON SCHEMA public TO doclens_owner;
SQL
