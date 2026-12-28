# NEXU ServerRescue

End-to-end backend, cloud infrastructure, Linux hardening, containerization, CI/CD, live incident response (A–E), and MongoDB backup/DR implementation built on AWS EC2 (`ap-south-1`, Ubuntu `24.04.5 LTS`).

> **Demo Environment Note:** During live verification on **2026-12-28**, the API ran on EC2 `i-021796616ce26b5ff` (`https://43.204.111.103`, self-signed SAN certificate — use `curl -k`). The instance is intended to be torn down via `terraform destroy` after evaluation to avoid ongoing AWS charges.

## Highlights

- **Backend API (`app/`):** Node.js `v22.24.0`, Express 5, Mongoose 9, JWT auth, `bcryptjs`, Zod 4 validation, Helmet, Winston structured JSON logs, graceful shutdown (`SIGTERM`/`SIGINT`), and **14 passing tests** using native `node:test` + `supertest`.
- **Infrastructure as Code (`terraform/`):** Single `t3.small` EC2 (`20 GiB` encrypted `gp3`, IMDSv2 enforced) and locked-down Security Group allowing SSH strictly from `<YOUR_IP>/32`, HTTP `80`, and HTTPS `443`.
- **Linux Hardening:** `2 GiB` swap, `00-nexu-hardening.conf` SSH policy, Fail2Ban (`systemd` backend + `iptables-multiport`), persistent `iptables`/`ip6tables` (`policy DROP`), non-root `nexu` `systemd` unit with sandboxing, `logrotate` (including `su root syslog` for `/var/log/nexu-backup.log`), and `*/15` disk-check cron.
- **Reverse Proxy & TLS (`nginx/`):** Nginx `1.24.0` HTTP->HTTPS `301` redirect, TLS 1.2/1.3 + HTTP/2, single clean security headers, `server_tokens off`, and blocked external access to ports `3000` and `27017`.
- **Database Security:** MongoDB `8.0.40` bound to `127.0.0.1:27017` with `authorization: enabled`, least-privilege `nexu_app` (`readWrite` on `nexu_serverrescue`), and `nexu_admin` for admin/backup/restore.
- **Docker & CI/CD (`Dockerfile`, `docker/`, `.github/workflows/ci-cd.yml`):** Multi-stage non-root `node:22-alpine` image (`uid=1000`, `cap_drop: ALL`), isolated staging (`3001`) and production (`3000`) Compose stacks, and GitHub Actions test -> GHCR immutable image build/push -> opt-in EC2 deploy with automatic/manual rollback.
- **Incident Drills (A–E) & DR:** Every incident simulated, diagnosed, recovered, and verified live on EC2, plus checksummed daily MongoDB backups and an isolated restore drill.

## API Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/` | Public | Service metadata & endpoint map |
| `GET` | `/health/live` | Public | Liveness probe (`200 ok`) |
| `GET` | `/health` | Public | Readiness probe (`200` DB connected / `503 degraded`) |
| `POST` | `/api/auth/register` | Public | Register user & issue JWT |
| `POST` | `/api/auth/login` | Public | Authenticate & issue JWT |
| `GET` | `/api/auth/me` | Bearer JWT | Current user profile (password stripped) |
| `GET`/`POST`/`PATCH`/`DELETE` | `/api/tasks` (`/:id`) | Bearer JWT | Scoped task CRUD with Zod + ObjectId validation |

## Quick Local Checks

```bash
# Run DB-free automated API & model tests (14 tests)
cd app
npm ci
npm test

# Validate Terraform config (requires terraform/terraform.tfvars with admin_cidr)
cd ..
cp terraform/terraform.tfvars.example terraform/terraform.tfvars
terraform -chdir=terraform init
terraform -chdir=terraform validate

# Validate Docker Compose configs
docker compose --env-file docker/.env.staging.example -f docker/docker-compose.staging.yml config --quiet
docker compose --env-file docker/.env.prod.example -f docker/docker-compose.prod.yml config --quiet
```

## Incident Response Summary (Details in `docs/incidents.md`)

| Incident | Root Cause | Result |
| --- | --- | --- |
| **A — App Unavailable** | Missing `JWT_SECRET` caused `NRestarts=5` crash-loop (`502`) | Restored env, `reset-failed`, `HTTP 200` |
| **B — Nginx 502** | Upstream typo `127.0.0.1:3009` while API healthy on `3000` | Fixed config + graceful reload (no API restart), `HTTP 200` |
| **C — DB Outage** | `mongod` stopped (`/health/live` `200`, `/health` `503`, login `500`) | Started `mongod`; auto-reconnected in `~12s`, auth still enforced |
| **D — Resource Exhaustion** | 2x CPU loops, `512 MiB` RAM hog, `2.1G` `/tmp` file | Killed PIDs, removed temp file; returned to `42%` disk & `1.2Gi` free RAM |
| **E — Failed Deploy** | Release `1.1.0-bad` failed readiness (`/health` `500`) | Atomic symlink rollback to `1.0.0` in **`1122ms`**, `HTTP 200` |

## Documentation & Repo Map

- [`docs/architecture.md`](docs/architecture.md) — Mermaid topology, verified versions, hardening layers, and production upgrade path
- [`docs/incidents.md`](docs/incidents.md) — Full Incident A–E RCAs, diagnostics, findings, and prevention
- [`docs/runbook.md`](docs/runbook.md) — Day-2 triage matrix, safe log inspection, rollback, Docker/`iptables` notes, and teardown
- [`docs/backup-and-dr.md`](docs/backup-and-dr.md) — Backup scripts, cron, checksums, RPO/RTO, and verified restore drill evidence
- `app/` — Express 5 + Mongoose 9 API and tests
- `terraform/` — Single EC2 host + locked-down SG IaC (`terraform.tfvars` & state gitignored)
- `systemd/` — Sandboxed `nexu-api.service` unit
- `nginx/` — Reverse proxy & TLS config
- `scripts/` — Disk monitor, MongoDB backup/restore scripts, cron drop-ins, and `logrotate` configs
- `docker/` & `Dockerfile` — Multi-stage image + staging/prod Compose stacks
- `.github/workflows/ci-cd.yml` — Automated CI/CD pipeline with health gate & rollback
- `screenshots/` — Evidence captures saved during live verification (add captures before final submission)

## Security Hygiene

- Real `.env` files, `terraform.tfvars`, state files, SSH private keys, database passwords, and JWT secrets are excluded from Git via `.gitignore`.
- Personal admin SSH CIDR (`admin_cidr`) is redacted as `<YOUR_IP>/32` across documentation.
