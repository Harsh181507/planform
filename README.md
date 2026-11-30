# Planform

Turns floor plans and room photos into editable 3D spaces. **All six phases are built.** You can upload a floor
plan, have its walls, doors and windows detected, set the scale, correct the result, build a 3D model, furnish and refinish it, and walk
through it. Rooms can also be read from photos, and redesigned by describing what you want. What is missing: [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

- [DEPLOY.md](DEPLOY.md): putting it on a VPS, step by step
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): services, data model, security, hardware, risks, roadmap
- [docs/SCENE_SCHEMA.md](docs/SCENE_SCHEMA.md): the scene document every pipeline will produce
- [docs/JOB_CONTRACT.md](docs/JOB_CONTRACT.md): how the API and workers talk
- [docs/API.md](docs/API.md): HTTP endpoints
- [docs/PLAN_PIPELINE.md](docs/PLAN_PIPELINE.md): how a plan becomes a model
- [docs/EDITOR.md](docs/EDITOR.md): the 3D editor and walkthrough
- [docs/PHOTOS.md](docs/PHOTOS.md): rooms from photos, models, licences
- [docs/DESIGN.md](docs/DESIGN.md): redesign by description, language models, adding furniture
- [docs/OPERATIONS.md](docs/OPERATIONS.md): deploying, monitoring, backups, load, CI
- [docs/ACCURACY.md](docs/ACCURACY.md): measured results, and what they do not prove

## Quick start

Only Docker is needed. On Windows run it in Git Bash.

```
bash setup.sh local
```

Then open http://localhost:8080. To put it on a server with a domain: **[DEPLOY.md](DEPLOY.md)**.

## Run everything by hand

Needs Docker (Compose 2.24 or newer) and Node 22.12 or newer.

```
npm install
node infra/scripts/init-env.mjs
docker compose up -d --build --wait
```

Open http://localhost:8080. To use another port, change `HTTP_PORT` in `.env` before starting. Use `localhost`, not `127.0.0.1`:
the API accepts state changes only from the address it is configured for.

### Rooms from photos

Optional, because it needs about 1 GB of models and up to 5.5 GB of memory.

```
node infra/scripts/fetch-models.mjs
docker compose --profile photo up -d --build --wait
```

Add `--with-metric` and `ALLOW_METRIC_DEPTH=true` in `.env` only after reading [docs/PHOTOS.md](docs/PHOTOS.md) on its licence.

## Develop

Throwaway databases on their own ports, so they cannot collide with ones you already run:

```
docker run -d --name planform-dev-mongo -p 127.0.0.1:27117:27017 mongo:8.0
docker run -d --name planform-dev-redis -p 127.0.0.1:6479:6379 redis:7.4-alpine redis-server --maxmemory-policy noeviction
npm run build:packages
```

API on 4100 (PowerShell):

```
$env:MONGO_URL="mongodb://127.0.0.1:27117/planform"; $env:REDIS_URL="redis://127.0.0.1:6479/0"; $env:STORAGE_ROOT="./storage"
$env:INTERNAL_API_TOKEN="local-development-token-local-development"; $env:WEB_ORIGINS="http://localhost:3100"; $env:COOKIE_SECURE="false"
npm run dev:api
```

Web on 3100: `$env:API_ORIGIN="http://localhost:4100"; npm run dev:web`

Worker, in Docker:

```
docker build --target runtime -t planform-recon services/reconstruction
docker run --rm -e REDIS_URL=redis://host.docker.internal:6479/0 -e INTERNAL_API_URL=http://host.docker.internal:4100 -e INTERNAL_API_TOKEN=local-development-token-local-development planform-recon
```

## Test

| What | Command | Needs |
|---|---|---|
| Scene schema, geometry, design engine, API | `npm test` | The two dev databases above |
| Worker | `docker build --target test -t planform-recon-test services/reconstruction` then `docker run --rm -m 4g planform-recon-test` | Docker |
| Browser | `npm run test:e2e` | Running stack. `E2E_BASE_URL` if not port 8080, `E2E_CHANNEL=chrome` to use installed Chrome. `E2E_PHOTOS=1` adds the photo tests, about 4 minutes. |
| Photo worker | `docker build -f services/reconstruction/Dockerfile.photo --target test -t planform-photo-test services/reconstruction` then `docker run --rm -m 6g -e MODELS_DIR=/models -v ./models:/models:ro planform-photo-test` | Docker. Model tests are skipped without the models. |
| Plan accuracy report | `docker run --rm planform-recon-test python -W ignore -m planform_recon.plan.evaluate` | Docker |
| Everything, as CI does | `bash infra/scripts/ci.sh` | Docker, bash |
| Restore drill, load test | `node infra/scripts/restore-drill.mjs`, `node infra/scripts/load-test.mjs` | Docker, built images |
| Crash recovery | `node infra/scripts/chaos-check.mjs` | Running local stack. It kills containers on purpose. |

Registration is limited to 30 per hour per address, so a second full browser run within the hour will hit it. Wait, or restart with fresh Redis data.

## Deploy

See [docs/OPERATIONS.md](docs/OPERATIONS.md): VPS, HTTPS, monitoring, backups, restore.

A worker on a separate GPU machine needs a private network or VPN route to Redis and to the API's port 4100, plus `REDIS_URL`,
`INTERNAL_API_URL` and `INTERNAL_API_TOKEN`. Neither port is published by the compose files. Never expose them to the internet.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `This request did not come from the app` | The browser address is not in `WEB_ORIGINS`. Open the exact address in the README, or change the setting. |
| Files stay on "Waiting for a worker" | Project settings shows whether a worker is online. Then `docker compose logs recon-worker`. |
| Mongo authentication fails after recreating `.env` | The old volume keeps the old password. Restore the old `.env`, or remove the volume to start empty. |
| Python on Windows: "filename or extension is too long" | The folder path is too deep. Use Docker, or move the project somewhere short. |
| Sign-in does not stick over plain HTTP | Production cookies need HTTPS. `COOKIE_SECURE=false` is for local use only. |
