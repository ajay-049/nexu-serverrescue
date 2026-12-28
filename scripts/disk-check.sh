#!/usr/bin/env bash
set -euo pipefail

DISK_THRESHOLD="${1:-80}"
INODE_THRESHOLD="${INODE_THRESHOLD:-80}"
MOUNT_POINT="${MOUNT_POINT:-/}"
LOG_FILE="${LOG_FILE:-/var/log/nexu-disk.log}"
HOSTNAME_SHORT="$(hostname -s)"
NOW="$(date -u '+%Y-%m-%dT%H:%M:%SZ')"

DISK_USAGE="$(df -P "$MOUNT_POINT" | awk 'NR==2 {gsub(/%/, "", $5); print $5}')"
DISK_AVAIL="$(df -Ph "$MOUNT_POINT" | awk 'NR==2 {print $4}')"
INODE_USAGE="$(df -Pi "$MOUNT_POINT" | awk 'NR==2 {gsub(/%/, "", $5); print $5}')"

STATUS="OK"
REASONS=()

if [[ "$DISK_USAGE" =~ ^[0-9]+$ ]] && (( DISK_USAGE >= DISK_THRESHOLD )); then
  STATUS="ALERT"
  REASONS+=("disk=${DISK_USAGE}%>=${DISK_THRESHOLD}%")
fi

if [[ "$INODE_USAGE" =~ ^[0-9]+$ ]] && (( INODE_USAGE >= INODE_THRESHOLD )); then
  STATUS="ALERT"
  REASONS+=("inode=${INODE_USAGE}%>=${INODE_THRESHOLD}%")
fi

if [[ "$STATUS" == "ALERT" ]]; then
  MSG="$NOW [$STATUS] host=$HOSTNAME_SHORT mount=$MOUNT_POINT disk=${DISK_USAGE}% avail=$DISK_AVAIL inode=${INODE_USAGE}% reasons=$(IFS=,; echo "${REASONS[*]}")"
  echo "$MSG" >> "$LOG_FILE"
  logger -t nexu-disk-check -p user.warning "$MSG"

  # Capture quick log-directory sizes for fast Incident D triage
  TOP_LOGS="$(du -sh /var/log/nexu /var/log/nginx /var/log/mongodb 2>/dev/null | tr '\n' ' ' || true)"
  echo "$NOW [DETAIL] log_sizes: $TOP_LOGS" >> "$LOG_FILE"

  # Optional webhook integration (set ALERT_WEBHOOK_URL in env/cron if needed)
  if [[ -n "${ALERT_WEBHOOK_URL:-}" ]]; then
    curl -fsS -m 5 -X POST -H 'Content-Type: application/json' \
      -d "{\"text\":\"$MSG\"}" "$ALERT_WEBHOOK_URL" >/dev/null || true
  fi
else
  echo "$NOW [OK] host=$HOSTNAME_SHORT mount=$MOUNT_POINT disk=${DISK_USAGE}% avail=$DISK_AVAIL inode=${INODE_USAGE}%" >> "$LOG_FILE"
fi
