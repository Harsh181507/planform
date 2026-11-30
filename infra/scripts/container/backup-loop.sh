#!/usr/bin/env bash
# Once a day at BACKUP_AT (UTC). "once" as argument runs now and exits.
set -uo pipefail
[ "${1:-}" != once ] || exec bash /scripts/backup-once.sh
trap 'exit 0' TERM INT
while true; do
  now="$(date -u +%s)"
  next="$(date -u -d "today ${BACKUP_AT:-02:30}" +%s)" || { echo "BACKUP_AT must look like 02:30" >&2; exit 1; }
  [ "$next" -gt "$now" ] || next=$(( next + 86400 ))
  sleep $(( next - now )) & wait $!
  bash /scripts/backup-once.sh || true
done
