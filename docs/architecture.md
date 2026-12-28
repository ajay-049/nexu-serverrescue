# Architecture Overview — NEXU ServerRescue

This document describes the single-EC2 architecture, security boundaries, runtime layout, and production upgrade path for `nexu-serverrescue`.

## System Topology

```mermaid
flowchart LR
    Client["Client / Reviewer"] -->|HTTPS 443 / HTTP 80->443| SG["AWS Security Group<br/>22 (admin /32), 80, 443"]
    SG --> FW["iptables / ip6tables<br/>(policy DROP, netfilter-persistent)"]
    FW --> Nginx["Nginx 1.24.0 Reverse Proxy<br/>TLS 1.2/1.3 (SAN self-signed)"]
    Nginx -->|HTTP 127.0.0.1:3000| API["nexu-api (systemd, user: nexu)<br/>Node.js v22.24.0 + Express 5"]
    API -->|127.0.0.1:27017 auth| Mongo["MongoDB 8.0.40<br/>nexu_app (readWrite)"]
    Cron["Cron Jobs<br/>disk-check (15m) & backup (02:30 UTC)"] --> Backups["/var/backups/nexu-mongo<br/>gzip archive + SHA-256 (7d)"]
    API --> Logs["journald + /var/log/nexu<br/>logrotate weekly"]
    GH["GitHub Actions CI/CD"] -->|Test + Build + Push| GHCR["GHCR Immutable Image<br/>sha-* / v* tags"]
    GHCR -.->|Opt-in deploy + auto-rollback| Docker["Docker Compose Stack<br/>(staging: 3001 / prod: 3000)"]
```

## Core Stack & Verified Versions

| Layer | Component | Verified Version / Sizing |
| --- | --- | --- |
| Cloud Host | AWS EC2 (`ap-south-1`, default VPC `vpc-0d21a622351368dba`) | `t3.small` (`1.9Gi` RAM + `2.0Gi` swap), `20 GiB` encrypted `gp3` |
| OS | Ubuntu Server LTS | `24.04.5 LTS` (`ami-01545e17d67f713fd`) |
| IaC | Terraform + `hashicorp/aws` | `v6.75.0` |
| Host Firewall | `iptables` + `netfilter-persistent` + Fail2Ban | `iptables v1.8.10 (nf_tables)`, Fail2Ban `1.0.2-3ubuntu0.1` |
| Reverse Proxy | Nginx | `1.24.0` (HTTP->HTTPS `301`, TLS 1.2/1.3, HTTP/2) |
| Runtime / API | Node.js / npm / Express / Mongoose / Zod | `v22.24.0` / `10.9.9` / Express 5 / Mongoose 9 / Zod 4 |
| Database | MongoDB Community + tools | `v8.0.40` / `mongosh 2.14.4` / `mongodump 100.20.1` |
| Containers | Docker Engine + Compose v2 | `29.1.3` / `v2.40.3` |

## Security & Hardening Layers

- **Network edge (AWS Security Group `sg-0d33792c876ff6cc5`):** Allows TCP `22` strictly from `<YOUR_IP>/32`, plus `80` and `443` from `0.0.0.0/0`. Ports `3000` and `27017` are closed externally.
- **Host firewall (`iptables` / `ip6tables`):** Default `INPUT DROP` and `FORWARD DROP` with loopback, `INVALID` drop, `ESTABLISHED,RELATED`, rate-limited ICMP, TCP `22`/`80`/`443`, and `5/min` drop logging (`IPTABLES-DROP:`). Static baseline rules persist across reboots via `netfilter-persistent` (saved prior to Fail2Ban and Docker).
- **SSH & brute-force defense:** Dedicated per-project `ed25519` key; `/etc/ssh/sshd_config.d/00-nexu-hardening.conf` sets `PermitRootLogin no`, `PasswordAuthentication no`, `KbdInteractiveAuthentication no`, `PubkeyAuthentication yes`, `MaxAuthTries 3`, and `X11Forwarding no`. Fail2Ban `sshd` jail uses `backend = systemd` and `banaction = iptables-multiport`.
- **AWS metadata & disk:** IMDSv2 enforced (`http_tokens = "required"`), root `gp3` volume encrypted with `delete_on_termination = true`.
- **Application isolation:** Runs as non-root `nexu` (`/usr/sbin/nologin`) bound to `127.0.0.1:3000` with `systemd` sandboxing (`NoNewPrivileges=true`, `PrivateTmp=true`, `ProtectSystem=strict`, `ProtectHome=true`, `ReadWritePaths=/var/log/nexu`). Production secrets live outside the release directory in `/etc/nexu/app.env` (`0640 root:nexu`).
- **Database least privilege:** `mongod` binds to `127.0.0.1:27017` with `security.authorization: enabled`. `nexu_app` has only `readWrite` on `nexu_serverrescue`; `nexu_admin` handles user administration, backup, and restore. Unauthenticated reads and cross-DB admin reads return `Unauthorized`.
- **HTTP & header hardening:** Helmet on Express plus Nginx `server_tokens off`, `proxy_hide_header` (preventing duplicate headers), and `always`-applied `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: no-referrer`.
- **Container hardening:** Multi-stage `node:22-alpine` image (`274MB` disk / `65.9MB` content) runs as `uid=1000(node)` with `no-new-privileges:true`, `cap_drop: [ALL]`, memory limits, and log rotation.

## Release Layout & Dual Deployment Support

- **Native `systemd` deployment (active on EC2):**
  - Immutable releases under `/opt/nexu-serverrescue/releases/<version>/`
  - Atomic symlink `/opt/nexu-serverrescue/current -> /opt/nexu-serverrescue/releases/1.0.0`
  - Logs in `/var/log/nexu/` and `journald` (`SyslogIdentifier=nexu-api`)
- **Docker Compose deployment (verified in staging):**
  - `docker/docker-compose.staging.yml` binds `127.0.0.1:3001:3000` on an isolated bridge network (`nexu_staging_net`) so it avoids colliding with live `systemd` port `3000`.
  - `docker/docker-compose.prod.yml` uses explicit immutable `APP_VERSION` tags and separate `MONGO_ROOT_*` / `MONGO_APP_*` credentials.

## Known Trade-offs & Production Upgrade Path

1. **TLS certificate & HSTS:** Uses a SAN-enabled self-signed certificate because no domain is attached to the assessment EC2 IP. With a domain (Route 53), replace with Let's Encrypt / AWS ACM and enable HSTS.
2. **Off-host backups & HA:** Backups currently reside on the host EBS volume. Production deployments should copy encrypted archives to AWS S3 (`--sse AES256`, lifecycle policy, cross-region replication) and move compute/data behind an ALB + Auto Scaling Group and a managed MongoDB replica set / Atlas.
3. **Startup error file flush:** Found during Incident A that Winston's async file transport did not flush before `process.exit(1)` on missing env vars, leaving `/var/log/nexu/error.log` empty while `journald` captured the full error. Future hardening should flush transports before exiting or route structured JSON purely through `stdout`/`journald`.
