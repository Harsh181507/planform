# Deploying on a VPS

From nothing to a working site, in about 30 minutes. Any VPS provider will do.

## What you need

- A VPS with **Ubuntu 24.04**, 2 vCPU, **8 GB memory**, 60 GB disk. To read room photos: 4 vCPU, **16 GB**. No GPU.
- A domain, or a subdomain, you can point at it. HTTPS is required: people cannot stay signed in without it.

## 1. Point the domain at the server

At your domain provider add an **A record** with the server's IPv4 address. Remove any AAAA record unless you set up IPv6. Check with `ping your-domain`.

## 2. Prepare the server

Sign in with SSH and run:

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git openssl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw --force enable
```

Sign out and in again, so that the docker group applies. If your provider has its own firewall, open ports 22, 80 and 443 there too.
With 8 GB of memory, add swap once, for building:

```bash
sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 3. Get the project

From a Git repository:

```bash
sudo mkdir -p /srv/planform && sudo chown $USER /srv/planform
git clone <repository address> /srv/planform && cd /srv/planform
```

Or from the zip file. On your computer: `scp planform.zip you@server:`. Then on the server:

```bash
sudo apt-get install -y unzip
sudo mkdir -p /srv/planform && sudo chown $USER /srv/planform
unzip -q ~/planform.zip -d /srv && cd /srv/planform
```

## 4. Start it

```bash
bash setup.sh vps your-domain.com you@example.com
```

Add `--photos` to read room photos as well. The first run builds everything and takes 10 to 20 minutes. It makes all passwords itself, gets the HTTPS certificate and starts the site, monitoring and daily backups.

When it ends, open https://your-domain.com and create an account.

## 5. Do these three things

1. **Copy `.env` somewhere safe, off the server.** It holds every password and the key to the backups.
2. **Copy backups off the server every day**, and renew the certificate. Run `crontab -e` and add:

   ```
   0 4 * * 1,4  cd /srv/planform && bash infra/scripts/renew-cert.sh
   30 3 * * *   rsync -a /srv/planform/backups/ you@another-machine:planform-backups/
   ```

3. Try a restore once: `sudo apt-get install -y nodejs && node infra/scripts/restore-drill.mjs`. It uses a temporary copy and leaves the site alone.

## Everyday

| | |
|---|---|
| Update | `git pull && bash infra/scripts/deploy.sh` (backs up first, and goes back if the new version does not start) |
| Is it running | `docker compose -f docker-compose.yml -f docker-compose.production.yml --profile ops ps` |
| Logs | `docker compose logs --tail 100 api` (or `recon-worker`, `nginx`, `web`) |
| Backup now | `bash infra/scripts/backup.sh` |
| Restore | `bash infra/scripts/restore.sh backups/<name> --yes` |
| Forgotten password | `docker compose exec api node dist/cli.js reset-password person@example.com` |
| Monitoring | `ssh -L 3300:127.0.0.1:3300 you@server`, then http://localhost:3300 |

## If something goes wrong

| What you see | What to do |
|---|---|
| `does not resolve yet` | The A record is missing or still spreading. Wait and run the same command again. |
| Certificate step fails | Ports 80 and 443 must be open in the provider's firewall too, and the domain must point here. Run `bash infra/scripts/deploy.sh` again. Let's Encrypt allows 5 failures an hour. |
| `port is already allocated` | Another web server runs here. `sudo systemctl disable --now apache2 nginx` |
| `permission denied ... docker.sock` | Sign out and in again after step 2. |
| Build is killed | Too little memory. Add the swap of step 2. |
| Files stay on "Waiting for a worker" | `docker compose logs --tail 50 recon-worker` |
| `This request did not come from the app` | Open exactly https://your-domain.com, as given to setup.sh. |

More in [docs/OPERATIONS.md](docs/OPERATIONS.md). These scripts have been tested on a development PC, and the production web server setup with a test certificate. The whole system also builds, starts, recovers and restores on GitHub's Ubuntu 24.04 machines. **The HTTPS steps have not been run on a rented VPS yet**: if a step fails, the output of that step says most.
