# Running Planform

## Deploy to a Hostinger VPS

At least 2 vCPU and 8 GB of memory. With room photos 4 vCPU and 16 GB. Nothing here needs a GPU or a cloud service.

1. Ubuntu with Docker and Node 22. `ufw allow OpenSSH; ufw allow 80,443/tcp; ufw enable`. Docker publishes ports past ufw, so the compose files publish only Nginx, and Grafana on 127.0.0.1.
2. Point the domain's A record at the server. No AAAA record unless the server answers on IPv6.
3. `node infra/scripts/init-env.mjs`, then set `DOMAIN`, `ACME_EMAIL` and `BACKUP_PASSPHRASE` in `.env`. Keep a copy of the passphrase elsewhere.
4. `bash infra/scripts/deploy.sh`. The same command updates: it backs up, builds, starts, and goes back to the previous images if the new ones do not become healthy.
5. Cron, as the same user:

```
0 4 * * 1,4  cd /srv/planform && bash infra/scripts/renew-cert.sh
30 3 * * *   rsync -a /srv/planform/backups/ you@elsewhere:planform-backups/
```

The backup service runs daily by itself. **Copy its result off the machine**: a backup on the same disk is not a backup.

After an update, new settings: `node infra/scripts/init-env.mjs --add`.

## Monitoring

`docker compose --profile ops up -d`. Grafana is on port 3300 of the server itself, user `admin`, password `GRAFANA_PASSWORD`. From your machine: `ssh -L 3300:127.0.0.1:3300 you@server`, then http://localhost:3300.

Prometheus keeps 30 days or 2 GB. It reads the API's metrics on a port Nginx does not know. Metrics hold no ids, names or addresses.

| Alert | When |
|---|---|
| ApiDown, DependencyDown, NoWorker | critical, after 1 to 2 minutes |
| JobsWaiting, JobsFailing | a job waits 5 minutes; 3 failures in 15 minutes that are not the file's fault |
| ServerErrors, SlowRequests | over 2% fail; one in twenty over a second |
| StorageLow, StorageCritical | 15% free; 3 GB free. At 1 GB uploads are refused. |
| RedisMemory, HostMemory, HostCpu | 80%; 8% left; full for 30 minutes |
| SignInsFailing | over 100 refused in 10 minutes |
| BackupFailed, BackupOld, BackupMissing | at once; 26 hours |

To be told: set `ALERT_WEBHOOK_URL` (any service that accepts a POST). deploy.sh then adds docker-compose.alerts.yml. Without it, alerts only show in Grafana.
A server that is off cannot say so. Use an outside check of the site as well.

## Backup and restore

| | |
|---|---|
| Now | `bash infra/scripts/backup.sh` |
| Contents | Database dump, stored files, counts, checksums. AES-256 when `BACKUP_PASSPHRASE` is set. |
| Kept | `BACKUP_KEEP_DAYS`, and always the newest three |
| Drill | `node infra/scripts/restore-drill.mjs`: restores into a separate stack, checks counts and file checksums, signs in. The running stack is untouched. Do it monthly. |
| Restore | `bash infra/scripts/restore.sh backups/<stamp> --yes` |

Each backup is complete, so size times the days kept must fit. Encryption protects against reading, not tampering. Not included: Redis (people sign in again, queued jobs are queued again), `.env`, models.

## Accounts and errors

`docker compose exec api node dist/cli.js`: `reset-password <email>`, `end-sessions <email>`, `errors`, `storage`. There is no email, so a forgotten password goes through you: make sure of who is asking.
Logs are JSON, 5 files of 10 MB per service. An error's request id is in the response, the log and `errors`. Errors are grouped, scrubbed of addresses and ids, and kept 30 days.

## Load

`node infra/scripts/load-test.mjs [people] [seconds] [longest pause ms]` makes a separate stack. On the development PC (Docker Desktop, 7.6 GB, load generator on the same machine), small homes of about 10 walls:

| | 30 people, pauses to 1 s | 60 people, pauses to 50 ms |
|---|---|---|
| Actions per second | 58 | 376, the limit of one API process |
| Opening and editing scenes, 95% within | 11 ms | 174 ms |
| Design proposals, 95% within | 222 ms | 778 ms |
| Failed | none | 1 of 326 designs: told to try again |

One worker container did 90 short jobs in 69 s. A CPU profile at the limit shows no single hot spot: MongoDB client, Mongoose and Node itself. A second API process is the next step and has not been tested. **A VPS will be slower. Run it there.**

## CI

`bash infra/scripts/ci.sh [static|unit|worker|browser|ops|all]`. `.github/workflows/ci.yml` calls the same script, and has not been run on GitHub.

## Never run

On a real server, with a real domain: deploy.sh, Let's Encrypt, the cron jobs. The going-back of deploy.sh was tested with a stand-in for Docker. The production Nginx configuration was tested locally with a self-signed certificate.
