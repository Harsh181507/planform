#!/usr/bin/env bash
# Sets everything up. Needs only Docker.
#   bash setup.sh local                              this computer, http://localhost:8080
#   bash setup.sh vps example.com you@example.com    a server with a domain, HTTPS included
# Add --photos to also read room photos: about 1 GB of models and up to 5.5 GB more memory.
set -euo pipefail
cd "$(dirname "$0")"
export MSYS_NO_PATHCONV=1
fail() { echo "Stopped: $1" >&2; exit 1; }
usage() { sed -n '2,5p' "$0" | sed 's/^# \{0,1\}//'; exit 1; }

photos=""; args=()
for a in "$@"; do if [ "$a" = --photos ]; then photos=1; else args+=("$a"); fi; done
mode="${args[0]:-}"; domain="${args[1]:-}"; email="${args[2]:-}"
case "$mode" in
  local) ;;
  vps)
    [[ "$domain" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || fail "give the domain in lower case, such as app.example.com"
    [[ "$email" =~ ^[^[:space:]@\'\"\$\`\\]+@[^[:space:]@\'\"\$\`\\]+\.[^[:space:]@\'\"\$\`\\]+$ ]] || fail "give an email address for Let's Encrypt" ;;
  *) usage ;;
esac

docker info >/dev/null 2>&1 || fail "Docker is not running, or this user may not use it (see DEPLOY.md, step 2)"
docker compose version >/dev/null 2>&1 || fail "Docker Compose is missing (see DEPLOY.md, step 2)"
here="$PWD"; if command -v cygpath >/dev/null; then here="$(cygpath -m "$PWD")"; fi
# Node from an image, so it need not be installed. Files belong to whoever runs this.
node_run() { docker run --rm -v "$here:/w" -w /w -u "$(id -u):$(id -g)" node:22-bookworm-slim node "$@"; }

mem=$(docker info --format '{{.MemTotal}}')
[ "$mem" -gt 3500000000 ] || fail "Docker has $((mem / 1000000000)) GB of memory. At least 4 GB is needed, 8 GB recommended."
[ -z "$photos" ] || [ "$mem" -gt 11000000000 ] || echo "Note: room photos want 12 GB or more. This has $((mem / 1000000000)) GB."

[ -f .env ] || node_run infra/scripts/init-env.mjs
node_run infra/scripts/init-env.mjs --add
chmod 600 .env 2>/dev/null || true
put() { # Rewrites one line of .env, whatever the value contains.
  awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k "=" v; f=1; next} {print} END{if(!f) print k "=" v}' .env > .env.new
  cat .env.new > .env; rm .env.new
}
get() { sed -n "s/^$1=//p" .env | tr -d '\r' | head -1; }

if [ -n "$photos" ]; then
  mkdir -p models
  node_run infra/scripts/fetch-models.mjs
  put WITH_PHOTOS 1
fi

if [ "$mode" = local ]; then
  profiles=(); [ -z "$photos" ] || profiles=(--profile photo)
  docker compose "${profiles[@]+"${profiles[@]}"}" up -d --build --wait
  echo; echo "Ready: http://localhost:${HTTP_PORT:-$(get HTTP_PORT)}   Stop it with: docker compose --profile photo down"
  exit 0
fi

put DOMAIN "$domain"; put ACME_EMAIL "$email"; put HTTP_PORT 80
if [ -z "$(get BACKUP_PASSPHRASE)" ]; then put BACKUP_PASSPHRASE "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"; fi
if command -v getent >/dev/null && ! getent ahosts "$domain" >/dev/null; then fail "$domain does not resolve yet. Point its A record at this server, wait, and try again."; fi
bash infra/scripts/deploy.sh
echo
echo "Ready: https://$domain"
echo "Copy .env to a safe place off this server now. Without BACKUP_PASSPHRASE in it, backups cannot be read."
echo "Monitoring: ssh -L 3300:127.0.0.1:3300 <you>@<server>, then http://localhost:3300, user admin, GRAFANA_PASSWORD in .env"
