# Incident Response & Root Cause Analysis (Incidents A–E)

All five incidents were simulated, diagnosed, recovered, and externally verified live on the AWS EC2 instance (`ap-south-1`, Ubuntu `24.04.5 LTS`) on **2026-12-28**.

## Summary Matrix

| ID | Scenario | External Symptom | Primary Root Cause | Recovery Action | Verification |
| --- | --- | --- | --- | --- | --- |
| **A** | Application Unavailable | HTTPS `502`, port `3000` closed | Missing `JWT_SECRET` caused startup crash-loop (`NRestarts=5`, `failed`) | Restored `/etc/nexu/app.env`, `reset-failed`, started `nexu-api` | `active`, `NRestarts=0`, external `HTTP 200` |
| **B** | Nginx `502 Bad Gateway` | HTTPS `502`, while `127.0.0.1:3000` returned `200` | Wrong Nginx upstream port (`127.0.0.1:3009` instead of `3000`) | Restored upstream config, `nginx -t`, graceful `reload` | Zero API restart (`MainPID=8755`), `HTTP 200` |
| **C** | Database Connection Failure | `/health/live` `200`, `/health` `503`, login `500` | `mongod` stopped; port `27017` closed | Started `mongod`; Mongoose auto-reconnected in `~12s` | Same API PID `8755`, auth still enforced, `HTTP 200` |
| **D** | Server Resource Exhaustion | CPU `~93-95%` x2, RAM `+~522 MiB`, disk `42% -> 53%` | Two CPU spin processes, memory hog, `2.1G` file in `/tmp` | Terminated offending PIDs, removed `/tmp/nexu-disk-hog.test` | Load/RAM/disk returned to baseline, `HTTP 200` |
| **E** | Failed Production Deployment | `systemd` `active` & `/health/live` `200`, `/health` `500` | Regression in release `1.1.0-bad` failed readiness gate | Atomic symlink rollback (`ln -sfn` + `mv -Tf`) to `1.0.0` | Recovered in **`1122ms`**, `NRestarts=0`, `HTTP 200` |

---

## Incident A — Application Unavailable (Crash Loop)

- **Timestamp:** `2026-12-28 12:11 UTC` (entered `failed` state after `33s` at `12:11:36 UTC`)
- **Simulation:** Backed up `/etc/nexu/app.env` to `/root/app.env.incidentA.bak`, commented out `JWT_SECRET`, and restarted `nexu-api`.
- **Diagnostics:**
  - `systemctl show nexu-api`: `ActiveState=failed`, `SubState=failed`, `Result=exit-code`, `NRestarts=5`, `Start request repeated too quickly.`
  - `ss -tlnp`: port `3000` not listening; direct `curl 127.0.0.1:3000/health` refused; Nginx returned `502 Bad Gateway`.
  - `journalctl -u nexu-api`: `{"error":"Missing required environment variables: JWT_SECRET","level":"error","message":"Failed to start server"}`.
  - Safe env-key check (`grep -E '^[A-Z_]+=' /etc/nexu/app.env | cut -d= -f1`) confirmed `JWT_SECRET` was absent without printing secret values.
- **Root Cause:** `validateEnv()` in `src/config/env.js` failed fast on missing `JWT_SECRET`, hitting `StartLimitBurst=5` (`RestartSec=5`).
- **Notable Finding:** `/var/log/nexu/error.log` remained empty while `journald` captured every crash line, because `process.exit(1)` ran before Winston's async file transport flushed.
- **Recovery:** Restored `/etc/nexu/app.env` (`0640 root:nexu`), ran `systemctl reset-failed nexu-api && systemctl start nexu-api`, and confirmed `active`, `NRestarts=0`, and external `HTTP 200` (`"database":"connected"`).
- **Prevention:** Pre-deploy env-key validator, store configs in AWS SSM Parameter Store / Secrets Manager, alert on non-200 `/health` probes, and flush logs before `process.exit(1)`.

## Incident B — Nginx `502 Bad Gateway`

- **Timestamp:** `2026-12-28 12:24:53 UTC`
- **Simulation:** Changed Nginx `upstream nexu_backend` from `127.0.0.1:3000` to `127.0.0.1:3009` and reloaded Nginx.
- **Diagnostics:**
  - Both `nginx` and `nexu-api` reported `active`, and `nginx -t` passed (syntax was valid).
  - Direct backend check `http://127.0.0.1:3000/health` returned `200`, while `https://127.0.0.1/health` returned `HTTP/2 502` (with security headers still intact via `always`).
  - `/var/log/nginx/nexu-api.error.log` logged: `connect() failed (111: Connection refused) while connecting to upstream ... upstream: "http://127.0.0.1:3009/health"`.
- **Root Cause:** Upstream port mismatch between Nginx (`3009`) and the healthy backend (`3000`).
- **Recovery:** Restored `/etc/nginx/sites-available/nexu-api.conf`, validated with `nginx -t`, and ran `systemctl reload nginx`. Backend `MainPID=8755` remained untouched (`NRestarts=0`), and external HTTPS returned `HTTP 200`.
- **Prevention:** Version-control Nginx configs, run CI port-consistency checks, and execute post-deploy smoke tests through Nginx rather than only against `127.0.0.1:3000`.

## Incident C — Database Connection Failure

- **Timestamp:** `2026-12-28 12:26:50 UTC`
- **Simulation:** Stopped `mongod` while keeping `nginx` and `nexu-api` running.
- **Diagnostics:**
  - `systemctl is-active`: `nginx` `active`, `nexu-api` `active`, `mongod` `inactive`; port `27017` not listening.
  - `/health/live` returned `HTTP 200` (`"status":"ok"`), while `/health` returned **`HTTP 503`** (`"status":"degraded"`, `"database":"disconnected"`).
  - `POST /api/auth/login` failed with `HTTP 500` after `5010ms` (client received safe `{"error":"Internal server error"}`; `journalctl` and `/var/log/nexu/app.log` captured `MongoServerSelectionError: connect ECONNREFUSED 127.0.0.1:27017`).
- **Root Cause:** `mongod` service down. Because `nexu-api.service` uses `Wants=mongod.service` (not `Requires=`), the API stayed alive to serve degraded readiness status rather than crashing into a `502`.
- **Recovery & Security Verification:** Started `mongod`. Mongoose auto-reconnected in `~12s` (attempt 6) with zero API restart (`API_PID_BEFORE=8755`, `API_PID_AFTER=8755`). Verified `bindIp: 127.0.0.1`, `authorization: enabled`, and unauthenticated query rejected (`UNAUTH_BLOCKED_OK: Unauthorized`). External HTTPS returned `HTTP 200`.
- **Prevention:** Alert on `/health` `503`, monitor `mongod` process and disk headroom, and maintain verified backups (see `docs/backup-and-dr.md`).

## Incident D — Server Resource Exhaustion

- **Timestamp:** `2026-12-28 12:30 UTC`
- **Baseline:** `load average: 0.00, 0.01, 0.02`, RAM used `649Mi` (`1.2Gi` available), `/` disk `7.7G / 19G (42%)`, inodes `5%`.
- **Simulation (bounded with `timeout 60` + `nice -n 10`):** Two CPU loops, one `512 MiB` memory allocator, and a `2G` file at `/tmp/nexu-disk-hog.test`.
- **Diagnostics Under Load:**
  - CPU: `top` showed `100.0 ni`; `python3` PIDs `9285` (`94.8%`) and `9286` (`92.7%`) saturated CPU.
  - RAM: Used jumped to `1.1Gi` (`770Mi` available); `python3` PID `9287` held `534568` KB RSS (`27.3%`).
  - Disk: `/` jumped to `9.7G (53%)`; `find /tmp -maxdepth 2 -type f -size +500M` isolated `/tmp/nexu-disk-hog.test` (`2.1G`).
  - Cron monitor `/var/log/nexu-disk.log` showed live healthy checks (`12:00:01Z`, `12:15:01Z`, `12:30:01Z [OK]`).
  - Because CPU hogs ran at `nice 10`, HTTPS `/health` stayed responsive (`UNDER_LOAD_HTTP 200`).
- **Recovery:** Terminated offending PIDs and deleted `/tmp/nexu-disk-hog.test`. Metrics returned to `643Mi` RAM used (`1.2Gi` available) and `7.7G (42%)` disk used; external HTTPS `/health` returned `HTTP 200`.
- **Prevention:** Disk-check cron (`80%` threshold) + `logrotate`, Docker `mem_limit` caps, `lsof +L1` checks when `df`/`du` diverge, and CloudWatch alarms + right-sizing/auto-scaling in production.

## Incident E — Failed Production Deployment & Rollback

- **Timestamp:** `2026-12-28 12:33:47 UTC`
- **Simulation:** Cloned `1.0.0` to `/opt/nexu-serverrescue/releases/1.1.0-bad`, injected a readiness regression into `src/routes/health.js` returning `HTTP 500`, atomically switched `current`, and restarted `nexu-api`.
- **Diagnostics:**
  - `systemctl is-active nexu-api` showed `active` and `/health/live` returned `HTTP 200`.
  - `/health` returned **`HTTP 500`** (`"release":"1.1.0-bad"`), and `journalctl` logged `Deployment regression: readiness check failed in release 1.1.0-bad`.
- **Root Cause:** Faulty application release passed process startup but failed post-deploy readiness checks.
- **Recovery:** Automated health gate triggered atomic rollback (`ln -sfn` + `mv -Tf`) back to `/opt/nexu-serverrescue/releases/1.0.0` and restarted `nexu-api`. Service returned to `HTTP 200` in **`1122ms`** (attempt 2, `NRestarts=0`). Removed temporary `1.1.0-bad` directory after capturing logs (in production, quarantine failed releases for forensics).
- **Prevention:** Mandatory CI tests and staging validation before prod, immutable versioned artifacts, and automated readiness-gated rollback (mirrored in `.github/workflows/ci-cd.yml` for Docker tags).
