#!/usr/bin/env bash
# Replaces the current data with a backup. Usage: restore.sh backups/<stamp> --yes     BACKUP_PASSPHRASE is needed for encrypted ones.
set -euo pipefail
export MSYS_NO_PATHCONV=1
src="$(cd "${1:?backup directory}" && pwd)"
[ "${2:-}" = "--yes" ] || { echo "This replaces the database and all stored files. Repeat with --yes."; exit 1; }
cd "$(dirname "$0")/../.."
(cd "$src" && sha256sum -c SHA256SUMS)
ext=""
if [ -f "$src/mongo.archive.gz.enc" ]; then
  ext=".enc"
  if [ -z "${BACKUP_PASSPHRASE:-}" ]; then BACKUP_PASSPHRASE="$(sed -n 's/^BACKUP_PASSPHRASE=//p' .env | tr -d '\r')"; fi
  [ -n "$BACKUP_PASSPHRASE" ] || { echo "This backup is encrypted. Set BACKUP_PASSPHRASE."; exit 1; }
  export BACKUP_PASSPHRASE
fi
unseal() {
  if [ -n "$ext" ]; then docker compose exec -T -e BACKUP_PASSPHRASE mongo openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE < "$1"; else cat "$1"; fi
}
# A wrong passphrase must be found out before anything is dropped.
[ "$(unseal "$src/mongo.archive.gz$ext" | head -c 2 | od -An -tx1 | tr -d ' \n' || true)" != "" ]
unseal "$src/storage.tar$ext" | docker compose exec -T mongo tar -tf - > /dev/null || { echo "The backup cannot be read. Wrong passphrase?"; exit 1; }

# Only what is running now is stopped, and started again.
running="$(docker compose --profile photo --profile ops ps --services --status running | grep -xE 'nginx|recon-worker|photo-worker|backup' | tr '\n' ' ' || true)"
[ -z "$running" ] || docker compose --profile photo --profile ops stop $running
unseal "$src/mongo.archive.gz$ext" | docker compose exec -T mongo sh -c \
  'mongorestore --quiet -u root -p "$MONGO_INITDB_ROOT_PASSWORD" --authenticationDatabase admin --nsInclude "planform.*" --drop --archive --gzip'
docker compose exec -T api sh -c 'rm -rf /data/storage/projects /data/storage/staging'
unseal "$src/storage.tar$ext" | docker compose exec -T api tar -C /data/storage --no-same-owner --no-overwrite-dir -xf -
[ -z "$running" ] || docker compose --profile photo --profile ops start $running
echo "Restored $src"
