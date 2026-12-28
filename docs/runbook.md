# Operations & Troubleshooting Runbook

## Fast Triage Matrix

| Symptom | First Check | Likely Layer | Next Action |
| --- | --- | --- | --- |
| `https://<EC2>/health` returns `502` | `curl -sS http://127.0.0.1:3000/health` | `200` = Nginx (Inc B); refused = App (Inc A) | Check `/var/log/nginx/nexu-api.error.log` or `journalctl -u nexu-api` |
| `/health/live` is `200`, `/health` is `503` | `systemctl status mongod` & `ss -tlnp \| grep 27017` | Database (Inc C) | Start/inspect `mongod` and `/var/log/mongodb/mongod.log` |
| High latency / SSH sluggish | `uptime`, `free -h`, `df -h /`, `df -i /` | Resources (Inc D) | Inspect `ps --sort=-%cpu`, `ps --sort=-%mem`, `find /tmp -size +500M`, `lsof +L1` |
| Bad release just deployed | `readlink -f /opt/nexu-serverrescue/current` | Deployment (Inc E) | Atomically switch `current` symlink back to previous release & restart |
| Backup log skipped by `logrotate` | `sudo logrotate -d /etc/logrotate.d/nexu-backup` | Logrotate config | Confirm `su root syslog` is present in `/etc/logrotate.d/nexu-backup` |

## Common Day-2 Commands (on EC2)

```bash
# Service health & listening sockets
systemctl status nginx nexu-api mongod fail2ban --no-pager
sudo ss -tlnp | grep -E ':(22|80|443|3000|27017)\b'

# Logs (never print /etc/nexu/app.env values directly)
sudo journalctl -u nexu-api -n 50 --no-pager
sudo tail -n 30 /var/log/nexu/app.log
sudo tail -n 30 /var/log/nginx/nexu-api.error.log
sudo tail -n 20 /var/log/nexu-disk.log
sudo tail -n 20 /var/log/nexu-backup.log

# Check present env key names safely (no secret values)
sudo grep -E '^[A-Z_]+=' /etc/nexu/app.env | cut -d= -f1

# Manual atomic symlink rollback
PREV="/opt/nexu-serverrescue/releases/1.0.0"
sudo ln -sfn "$PREV" /opt/nexu-serverrescue/current.tmp
sudo mv -Tf /opt/nexu-serverrescue/current.tmp /opt/nexu-serverrescue/current
sudo systemctl restart nexu-api
```

## Firewall & Docker Coexistence Note

- `iptables` baseline rules are persisted via `netfilter-persistent` (`/etc/iptables/rules.v4` and `rules.v6`).
- Because Docker manages its own `DOCKER` / `DOCKER-USER` chains, avoid running `iptables -F` blindly on a running Docker host. Inspect rules with `sudo iptables -L INPUT -n -v --line-numbers`.

## Root-Only Directory Wildcard Pitfall

`/var/backups/nexu-mongo` is `0700 root:root`. Running `sudo ls /var/backups/nexu-mongo/*.gz` fails because bash expands `*` before `sudo` elevates privileges. Use `sudo find` with a quoted pattern instead:

```bash
sudo find /var/backups/nexu-mongo -maxdepth 1 -type f -name 'nexu-mongo-*.archive.gz'
```

## Enabling GitHub Actions CD to EC2 (Optional Cutover)

`.github/workflows/ci-cd.yml` runs `test` and `build-and-push` safely by default. To activate the opt-in `deploy` job for Docker-based deployment:

1. Prepare `/opt/nexu-serverrescue-docker` on EC2 with `docker/docker-compose.*.yml` and real `.env.staging` / `.env.prod` (never committed).
2. Add GitHub repository secrets: `EC2_HOST`, `EC2_USER`, `EC2_SSH_KEY`, and optionally `EC2_KNOWN_HOSTS`.
3. Set repository variable `ENABLE_EC2_DEPLOY=true`.
4. To roll back manually, trigger **CI/CD Pipeline** via `workflow_dispatch` with `rollback_tag=<previous-sha-or-v-tag>`.

## Safe Teardown (Post-Evaluation)

```bash
cd ~/nexu-serverrescue
terraform -chdir=terraform destroy
```

The root `gp3` EBS volume has `delete_on_termination = true`, so `terraform destroy` cleans up the EC2 instance, Security Group, rules, key pair, and volume.
