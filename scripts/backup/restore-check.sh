#!/usr/bin/env bash
# Proves a backup is usable: decrypts it, restores it into an EMPTY database and
# checks that the application's tables are there. Never point it at production.
#
# Usage: restore-check.sh <file.dump.gpg>
# Env:   BACKUP_PASSPHRASE, RESTORE_DATABASE_URL (a throwaway database)
set -euo pipefail

encrypted="${1:?usage: restore-check.sh <file.dump.gpg>}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
: "${RESTORE_DATABASE_URL:?RESTORE_DATABASE_URL is not set}"
SCHEMA="employee_routes"

case "$RESTORE_DATABASE_URL" in
  *supabase.com*) echo "Refusing to restore into Supabase: use a throwaway database" >&2; exit 1 ;;
esac

if [ -f "$encrypted.sha256" ]; then
  (cd "$(dirname "$encrypted")" && sha256sum --check --quiet "$(basename "$encrypted").sha256")
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
dump="$work/restore.dump"
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --decrypt --output "$dump" "$encrypted" 3<<<"$BACKUP_PASSPHRASE"

pg_restore --dbname="$RESTORE_DATABASE_URL" --no-owner --no-privileges --exit-on-error "$dump"

tables="$(psql "$RESTORE_DATABASE_URL" -Atc "SELECT count(*) FROM information_schema.tables WHERE table_schema = '$SCHEMA' AND table_name IN ('users','organizations','memberships','employees','schema_migrations')")"
if [ "$tables" != "5" ]; then
  echo "Restore check failed: expected 5 tables in $SCHEMA, found $tables" >&2
  exit 1
fi
counts="$(psql "$RESTORE_DATABASE_URL" -Atc "SELECT 'organizations=' || (SELECT count(*) FROM $SCHEMA.organizations) || ' users=' || (SELECT count(*) FROM $SCHEMA.users) || ' employees=' || (SELECT count(*) FROM $SCHEMA.employees) || ' migrations=' || (SELECT string_agg(version::text, ',') FROM $SCHEMA.schema_migrations)")"
echo "RESTORE_OK $counts"
