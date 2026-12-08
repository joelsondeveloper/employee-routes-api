#!/usr/bin/env bash
# Daily backup of the employee_routes schema (P0-4b). Never touches `public`,
# which belongs to another application in the shared Supabase project.
#
# Env:
#   BACKUP_DATABASE_URL  postgresql://employee_routes.<ref>:<password>@aws-1-ca-central-1.pooler.supabase.com:5432/postgres
#                        (Supabase SESSION pooler, port 5432; pg_dump needs a session)
#   DATABASE_CA_CERT     PEM of the Supabase CA (same value as in Vercel)
#   BACKUP_PASSPHRASE    symmetric GPG passphrase (32+ chars)
#   OUT_DIR              where the encrypted file is written (default: ./backup-out)
#   BACKUP_SSLMODE       verify-full (default). Only local tests may use "disable".
set -euo pipefail

: "${BACKUP_DATABASE_URL:?secret BACKUP_DATABASE_URL is not set}"
: "${BACKUP_PASSPHRASE:?secret BACKUP_PASSPHRASE is not set}"
OUT_DIR="${OUT_DIR:-backup-out}"
SSLMODE="${BACKUP_SSLMODE:-verify-full}"
SCHEMA="employee_routes"

if [ "${#BACKUP_PASSPHRASE}" -lt 32 ]; then
  echo "BACKUP_PASSPHRASE must have at least 32 characters" >&2
  exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"

export PGSSLMODE="$SSLMODE"
if [ "$SSLMODE" != "disable" ]; then
  : "${DATABASE_CA_CERT:?secret DATABASE_CA_CERT is not set}"
  printf '%s\n' "$DATABASE_CA_CERT" | sed 's/\\n/\n/g' > "$work/ca.crt"
  export PGSSLROOTCERT="$work/ca.crt"
fi

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
dump="$work/$SCHEMA-$stamp.dump"

pg_dump --dbname="$BACKUP_DATABASE_URL" \
  --schema="$SCHEMA" --format=custom --no-owner --no-privileges \
  --file="$dump"

# Safety net: the archive must contain the application's tables and nothing from public.
listing="$(pg_restore --list "$dump")"
if printf '%s\n' "$listing" | grep -qE ' (TABLE|TABLE DATA|SEQUENCE|FUNCTION) public '; then
  echo "Refusing to keep a dump that contains objects from the public schema" >&2
  exit 1
fi
for table in users organizations memberships employees schema_migrations; do
  if ! printf '%s\n' "$listing" | grep -qE " TABLE $SCHEMA $table "; then
    echo "Dump is missing table $SCHEMA.$table" >&2
    exit 1
  fi
done

mkdir -p "$OUT_DIR"
encrypted="$OUT_DIR/$SCHEMA-$stamp.dump.gpg"
gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-fd 3 \
  --symmetric --cipher-algo AES256 --output "$encrypted" "$dump" 3<<<"$BACKUP_PASSPHRASE"
(cd "$OUT_DIR" && sha256sum "$(basename "$encrypted")" > "$(basename "$encrypted").sha256")

echo "BACKUP_OK file=$(basename "$encrypted") bytes=$(stat -c %s "$encrypted")"
