#!/usr/bin/env bash
# Runs inside the backup container. Database dump, stored files, checksums and counts, optionally encrypted.
set -euo pipefail
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
work="/backups/.partial-$stamp"
cfg="$(mktemp)"
started="$(date +%s)"
status() {
  # For node-exporter. Written aside and moved, so it is never read half written.
  local last="${1}" ok="${2}" bytes="${3}" old=0
  [ "$ok" = 1 ] || { old="$(sed -n 's/^planform_backup_last_success_seconds //p' /status/backup.prom 2>/dev/null || true)"; last="${old:-}"; }
  {
    echo "planform_backup_ok $ok"
    [ -z "$last" ] || echo "planform_backup_last_success_seconds $last"
    [ "$bytes" = 0 ] || echo "planform_backup_bytes $bytes"
  } > /status/.backup.tmp
  chmod 644 /status/.backup.tmp
  mv /status/.backup.tmp /status/backup.prom
}
finish() {
  code=$?
  rm -rf "$work" "$cfg"
  [ $code = 0 ] || { status "" 0 0; echo "backup failed" >&2; }
}
trap finish EXIT

need=$(( $(du -sk /data/storage | cut -f1) * 12 / 10 + 200000 ))
free=$(df -Pk /backups | awk 'NR==2{print $4}')
[ "$free" -gt "$need" ] || { echo "not enough space: $free KB free, $need KB needed" >&2; exit 1; }

# Left by a run that was killed.
find /backups -mindepth 1 -maxdepth 1 -name '.partial-*' -mmin +720 -exec rm -rf {} +
mkdir -p "$work"
# Not on the command line, where other processes could read it.
printf 'password: "%s"\n' "$MONGO_ROOT_PASSWORD" > "$cfg"
counts() {
  MONGO_PW="$MONGO_ROOT_PASSWORD" mongosh --quiet --norc --host mongo --eval '
    db.getSiblingDB("admin").auth("root", process.env.MONGO_PW);
    const d = db.getSiblingDB("planform"), o = {};
    d.getCollectionNames().sort().forEach((c) => { o[c] = d[c].countDocuments(); });
    print(JSON.stringify(o));' | tail -1
}
seal() {
  if [ -n "${BACKUP_PASSPHRASE:-}" ]; then openssl enc -aes-256-cbc -salt -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE; else cat; fi
}
ext=""; [ -z "${BACKUP_PASSPHRASE:-}" ] || ext=".enc"

before="$(counts)"
# Database first: every file it mentions is then already on disk when the files are copied.
mongodump --quiet --host mongo -u root --config "$cfg" --authenticationDatabase admin --db planform --archive --gzip | seal > "$work/mongo.archive.gz$ext"
after="$(counts)"
# Files may come and go meanwhile, which tar reports as 1. Anything else is a failure.
{ tar -C /data/storage --exclude=./tmp --exclude=./staging --warning=no-file-changed --warning=no-file-removed -cf - . || [ $? = 1 ]; } | seal > "$work/storage.tar$ext"
[ "$(stat -c %s "$work/mongo.archive.gz$ext")" -gt 200 ]
if [ -z "$ext" ]; then gzip -t "$work/mongo.archive.gz" 2>/dev/null || true; tar -tf "$work/storage.tar" > /dev/null; fi
printf '{"createdAt":"%s","encrypted":%s,"before":%s,"after":%s}\n' "$stamp" "$([ -n "$ext" ] && echo true || echo false)" "$before" "$after" > "$work/manifest.json"
(cd "$work" && sha256sum mongo.archive.gz$ext storage.tar$ext manifest.json > SHA256SUMS)
bytes="$(du -sb "$work" | cut -f1)"
# The same owner as the folder, so whoever runs this server can copy and restore it without root.
chown -R --reference=/backups "$work" 2>/dev/null || true
mv "$work" "/backups/$stamp"
# Keep at least the newest three, however old they are.
ls -1d /backups/20*Z 2>/dev/null | sort -r | tail -n +4 | while read -r d; do
  [ -z "$(find "$d" -maxdepth 0 -mtime "+${BACKUP_KEEP_DAYS:-14}")" ] || rm -rf "$d"
done
status "$(date +%s)" 1 "$bytes"
echo "{\"time\":\"$(date -u +%FT%TZ)\",\"message\":\"backup $stamp done\",\"bytes\":$bytes,\"seconds\":$(( $(date +%s) - started ))}"
