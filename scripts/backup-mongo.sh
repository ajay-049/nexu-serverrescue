#!/usr/bin/env bash
set -euo pipefail
umask 077

ENV_FILE="/root/.nexu-mongo-admin.env"
BACKUP_DIR="/var/backups/nexu-mongo"
LOG_FILE="/var/log/nexu-backup.log"
LOCK_FILE="/var/lock/nexu-mongo-backup.lock"
RETENTION_DAYS="${RETENTION_DAYS:-7}"

if [ "$(id -u)" -ne 0 ]; then
  echo "ERROR: Run backup-mongo.sh as root." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR" "$(dirname "$LOG_FILE")" "$(dirname "$LOCK_FILE")"
chmod 700 "$BACKUP_DIR"
touch "$LOG_FILE"

exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) [SKIP] Another MongoDB backup is already running" >> "$LOG_FILE"
  exit 0
fi

# shellcheck disable=SC1090
source "$ENV_FILE"

CFG_FILE="$(mktemp /tmp/nexu-mongodump.XXXXXX)"
chmod 600 "$CFG_FILE"
trap 'rm -f "$CFG_FILE"' EXIT
printf 'password: "%s"\n' "$MONGO_ADMIN_PASS" > "$CFG_FILE"

TS="$(date -u +%Y%m%dT%H%M%SZ)"
ARCHIVE_NAME="nexu-mongo-${MONGO_DB}-${TS}.archive.gz"
ARCHIVE_PATH="${BACKUP_DIR}/${ARCHIVE_NAME}"

if ! mongodump \
  --host 127.0.0.1 \
  --port 27017 \
  --username "$MONGO_ADMIN_USER" \
  --authenticationDatabase admin \
  --config "$CFG_FILE" \
  --db "$MONGO_DB" \
  --gzip \
  --archive="$ARCHIVE_PATH" \
  --quiet; then
  rm -f "$ARCHIVE_PATH" "${ARCHIVE_PATH}.sha256"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) [FAIL] db=${MONGO_DB} mongodump failed" >> "$LOG_FILE"
  exit 1
fi

(cd "$BACKUP_DIR" && sha256sum "$ARCHIVE_NAME" > "${ARCHIVE_NAME}.sha256")
chmod 600 "$ARCHIVE_PATH" "${ARCHIVE_PATH}.sha256"

# Optional off-host copy (production):
# aws s3 cp "$ARCHIVE_PATH" "s3://<your-encrypted-backup-bucket>/mongo/${ARCHIVE_NAME}" --sse AES256
# aws s3 cp "${ARCHIVE_PATH}.sha256" "s3://<your-encrypted-backup-bucket>/mongo/${ARCHIVE_NAME}.sha256" --sse AES256

SIZE="$(du -h "$ARCHIVE_PATH" | awk '{print $1}')"
DELETED_COUNT="$(find "$BACKUP_DIR" -maxdepth 1 -type f \
  \( -name 'nexu-mongo-*.archive.gz' -o -name 'nexu-mongo-*.archive.gz.sha256' \) \
  -mtime +"$RETENTION_DAYS" -print -delete | wc -l)"

echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) [OK] db=${MONGO_DB} file=${ARCHIVE_NAME} size=${SIZE} retention=${RETENTION_DAYS}d pruned=${DELETED_COUNT}" >> "$LOG_FILE"
echo "BACKUP_OK: ${ARCHIVE_PATH} (${SIZE})"
