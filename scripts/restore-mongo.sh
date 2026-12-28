#!/usr/bin/env bash
set -euo pipefail

ENV_FILE="/root/.nexu-mongo-admin.env"
ARCHIVE_PATH="${1:-}"
TARGET_DB="${2:-}"

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: Run restore-mongo.sh as root." >&2
  exit 1
fi

if [ -z "$ARCHIVE_PATH" ] || [ ! -f "$ARCHIVE_PATH" ]; then
  echo "Usage: $0 <archive.gz> [target_db]" >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$ENV_FILE"
TARGET_DB="${TARGET_DB:-${MONGO_DB}_restore_test}"

if [ "$TARGET_DB" = "$MONGO_DB" ] && [ "${ALLOW_PROD_RESTORE:-no}" != "yes" ]; then
  echo "Refusing to overwrite live DB '${MONGO_DB}'. Set ALLOW_PROD_RESTORE=yes to confirm." >&2
  exit 1
fi

if [ -f "${ARCHIVE_PATH}.sha256" ]; then
  (cd "$(dirname "$ARCHIVE_PATH")" && sha256sum -c "$(basename "$ARCHIVE_PATH").sha256")
fi

CFG_FILE="$(mktemp /tmp/nexu-mongorestore.XXXXXX)"
chmod 600 "$CFG_FILE"
trap 'rm -f "$CFG_FILE"' EXIT
printf 'password: "%s"\n' "$MONGO_ADMIN_PASS" > "$CFG_FILE"

mongorestore \
  --host 127.0.0.1 \
  --port 27017 \
  --username "$MONGO_ADMIN_USER" \
  --authenticationDatabase admin \
  --config "$CFG_FILE" \
  --gzip \
  --archive="$ARCHIVE_PATH" \
  --nsFrom="${MONGO_DB}.*" \
  --nsTo="${TARGET_DB}.*" \
  --drop \
  --quiet

echo "RESTORE_OK: ${ARCHIVE_PATH} -> ${TARGET_DB}"
