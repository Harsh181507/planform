#!/usr/bin/env bash
# Every check there is, in the order that fails fastest. The same script runs on a developer's machine and in CI.
# Usage: infra/scripts/ci.sh [static|unit|worker|browser|ops|all]
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
what="${1:-all}"
on() { [ "$what" = all ] || [ "$what" = "$1" ]; }
say() { printf '\n== %s\n' "$1"; }
here() { if command -v cygpath >/dev/null; then cygpath -m "$PWD"; else echo "$PWD"; fi; }

if on static; then
  say "Types"
  npm run build:packages >/dev/null
  npm run typecheck -w @planform/api
  npm run typecheck -w @planform/web
  say "Compose files"
  docker compose --profile ops --profile photo config -q
  DOMAIN=example.com ALERT_WEBHOOK_URL=http://x docker compose -f docker-compose.yml -f docker-compose.production.yml -f docker-compose.alerts.yml --profile ops --profile photo --profile tls config -q
  say "Alert rules"
  docker run --rm -v "$(here)/infra/monitoring/prometheus:/r:ro" --entrypoint promtool prom/prometheus:v3.5.0 check rules /r/alerts.yml
  docker run --rm -v "$(here)/infra/monitoring/prometheus:/r:ro" --entrypoint promtool prom/prometheus:v3.5.0 test rules /r/alerts.test.yml
  say "Catalog and schema are exported"
  before="$(cat services/reconstruction/planform_recon/data/catalog.json | sha256sum)"
  npm run catalog:export >/dev/null
  [ "$before" = "$(cat services/reconstruction/planform_recon/data/catalog.json | sha256sum)" ] || { echo "Run npm run catalog:export and keep the result"; exit 1; }
  say "Known vulnerabilities in what is shipped"
  npm audit --omit=dev --audit-level=high
fi

if on unit; then
  say "Packages and API"
  m=planform-ci-mongo r=planform-ci-redis
  docker rm -f $m $r >/dev/null 2>&1 || true
  trap 'docker rm -f planform-ci-mongo planform-ci-redis >/dev/null 2>&1 || true' EXIT
  docker run -d --name $m -p 127.0.0.1:27118:27017 mongo:8.0 >/dev/null
  docker run -d --name $r -p 127.0.0.1:6480:6379 redis:7.4-alpine redis-server --maxmemory-policy noeviction >/dev/null
  for _ in $(seq 40); do docker exec $m mongosh --quiet --eval 1 >/dev/null 2>&1 && break; sleep 1; done
  TEST_MONGO_URL=mongodb://127.0.0.1:27118 TEST_REDIS_URL=redis://127.0.0.1:6480/15 npm test
fi

if on worker; then
  say "Worker"
  docker build -q --target test -t planform-recon-test services/reconstruction
  docker run --rm -m 4g planform-recon-test
fi

if on browser || on ops; then
  say "Stack"
  [ -f .env ] || node infra/scripts/init-env.mjs
  docker compose build -q
  # The browser tests register more people in an hour than one address may. Put back at the end.
  RATE_LIMIT_FACTOR=20 docker compose up -d --wait --quiet-pull
  port="$(sed -n 's/^HTTP_PORT=//p' .env | tr -d '\r')"
fi
if on browser; then
  say "Browser"
  (cd e2e && E2E_BASE_URL="http://localhost:${port:-8080}" npx playwright test)
fi
if on ops; then
  say "Recovery, backup and restore"
  node infra/scripts/chaos-check.mjs
  bash infra/scripts/backup.sh
  node infra/scripts/restore-drill.mjs
fi
if on browser || on ops; then docker compose up -d --wait >/dev/null 2>&1; fi
say "Done: $what"
