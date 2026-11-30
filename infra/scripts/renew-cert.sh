#!/usr/bin/env bash
# From cron, twice a week. Does nothing until the certificate is due.
set -euo pipefail
cd "$(dirname "$0")/../.."
set -a; . ./.env; set +a
dc() { docker compose -f docker-compose.yml -f docker-compose.production.yml "$@"; }
dc run --rm certbot certonly --webroot -w /var/www/acme -d "$DOMAIN" -m "$ACME_EMAIL" --agree-tos --non-interactive --keep-until-expiring
dc run --rm --entrypoint sh certbot -c "cp -L /etc/letsencrypt/live/$DOMAIN/fullchain.pem /etc/letsencrypt/live/$DOMAIN/privkey.pem /certs/ && chmod 644 /certs/*.pem"
dc exec -T nginx nginx -s reload
