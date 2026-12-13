#!/bin/sh
set -eu

: "${MIGRATION_DB_PASSWORD:?Set the migration owner password}"
case "$MIGRATION_DB_PASSWORD" in
  *[!A-Za-z0-9_-]*) echo 'Use a generated base64url migration password.' >&2; exit 1 ;;
esac
test "${#MIGRATION_DB_PASSWORD}" -ge 43
export PGPASSWORD="$MIGRATION_DB_PASSWORD"
unset MIGRATION_DB_PASSWORD
export PGHOST=postgres PGPORT=5432 PGDATABASE=hotlap PGUSER=hotlap_owner PGCONNECT_TIMEOUT=5
export DATABASE_URL="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT/$PGDATABASE"

owner=$(psql -XAt -v ON_ERROR_STOP=1 -c \
  "SELECT current_user = 'hotlap_owner' AND current_database() = 'hotlap'
    AND datdba = current_user::regrole AND NOT rolsuper
    FROM pg_database JOIN pg_roles ON rolname = current_user WHERE datname = current_database()")
test "$owner" = t || { echo 'Unexpected migration database identity.' >&2; exit 1; }

node node_modules/prisma/build/index.js migrate deploy
exec psql -X -v ON_ERROR_STOP=1 \
  -v runtime_role=hotlap_runtime -v worker_role=hotlap_worker -v audit_export_role=hotlap_audit \
  -f ../prisma/ops/runtime-grants.sql -f ../prisma/ops/worker-grants.sql
