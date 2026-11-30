#!/usr/bin/env bash
# First run and updates on a VPS with Docker installed, from the repository root, with DNS already pointing here.
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f .env ] || { echo "Create .env first: node infra/scripts/init-env.mjs, then set DOMAIN and ACME_EMAIL"; exit 1; }
set -a; . ./.env; set +a
: "${DOMAIN:?set DOMAIN in .env}" "${ACME_EMAIL:?set ACME_EMAIL in .env}"
files=(-f docker-compose.yml -f docker-compose.production.yml)
[ -z "${ALERT_WEBHOOK_URL:-}" ] || files+=(-f docker-compose.alerts.yml)
profiles=(--profile ops)
[ -z "${WITH_PHOTOS:-}" ] || profiles+=(--profile photo)
dc() { docker compose "${files[@]}" "${profiles[@]}" "$@"; }
images=(planform-api planform-web planform-recon planform-photo)

free=$(df -Pk . | awk 'NR==2{print $4}')
[ "$free" -gt 8000000 ] || { echo "Less than 8 GB of disk is free. Try: docker image prune"; exit 1; }

certs=infra/nginx/certs
if [ ! -f "$certs/fullchain.pem" ]; then
  # Nginx cannot start without a certificate, and Let's Encrypt cannot issue one until Nginx answers.
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=$DOMAIN" -keyout "$certs/privkey.pem" -out "$certs/fullchain.pem" 2>/dev/null
  chmod 644 "$certs/privkey.pem"
  touch "$certs/.temporary"
fi

# An update starts from a backup and the images that work now.
if [ -n "$(dc ps -q mongo 2>/dev/null)" ]; then dc run --rm -T backup once; fi
for i in "${images[@]}"; do docker image inspect "$i" >/dev/null 2>&1 && docker tag "$i" "$i:previous" || true; done

dc build
if ! dc up -d --remove-orphans --wait; then
  echo "The new version did not become healthy. Going back."
  for i in "${images[@]}"; do docker image inspect "$i:previous" >/dev/null 2>&1 && docker tag "$i:previous" "$i" || true; done
  dc up -d --no-build --wait
  echo "The previous version is running again. The database was not changed back; the backup above can be."
  exit 1
fi

# Obtains the certificate the first time and renews it when due. Run this script weekly from cron.
dc run --rm certbot certonly --webroot -w /var/www/acme -d "$DOMAIN" -m "$ACME_EMAIL" --agree-tos --non-interactive --keep-until-expiring
dc run --rm --entrypoint sh certbot -c "cp -L /etc/letsencrypt/live/$DOMAIN/fullchain.pem /etc/letsencrypt/live/$DOMAIN/privkey.pem /certs/ && chmod 644 /certs/*.pem"
rm -f "$certs/.temporary"
dc exec nginx nginx -s reload
dc ps
