# Backup Automation & Disaster Recovery

## Strategy & Controls

For this single-EC2 assessment environment, the project implements the **Backup & Restore** DR tier:

- **Tooling:** `mongodump` / `mongorestore` (`--gzip --archive`) wrapped by `scripts/backup-mongo.sh` and `scripts/restore-mongo.sh` (installed at `/usr/local/bin/nexu-mongo-backup.sh` and `/usr/local/bin/nexu-mongo-restore.sh` with mode `0750 root:root`).
- **Schedule:** Daily at `02:30 UTC` via `/etc/cron.d/nexu-mongo-backup` (`30 2 * * * root /usr/local/bin/nexu-mongo-backup.sh`).
- **Retention & Locking:** `7` days local retention (`RETENTION_DAYS=7`) with `flock -n` (`/var/lock/nexu-mongo-backup.lock`) to prevent overlapping runs.
- **Credential & Archive Security:** Credentials are read from `/root/.nexu-mongo-admin.env` (`0600`) and passed through a `0600` temporary YAML `--config` file deleted on exit rather than CLI flags visible in `ps aux`. Backups live in `/var/backups/nexu-mongo` (`0700`), archives and checksums are `0600`, and each archive gets a `.sha256` file verified before restore.
- **Restore Guardrail:** `restore-mongo.sh` defaults to `<db>_restore_test` and refuses to overwrite live `nexu_serverrescue` unless `ALLOW_PROD_RESTORE=yes` is explicitly set.
- **RPO / RTO:**
  - Current daily cron provides an **RPO of up to ~24 hours** (for accidental deletion or logical corruption) and an **RTO of typically a few minutes** for local restore.
  - Because archives reside on the same EBS volume, off-host replication is required for full EBS/AZ loss; `scripts/backup-mongo.sh` includes commented AWS S3 upload hooks (`--sse AES256`).

## Verified Restore Drill Evidence (`2026-12-28`)

1. **Seed via live HTTPS API:** Registered temporary user `dr-drill@nexu.local` and created task `6b3258f512f9281633366273` (`"DR backup verification record"`).
2. **Backup executed:** Created `/var/backups/nexu-mongo/nexu-mongo-nexu_serverrescue-20261228T124125Z.archive.gz` (`696` bytes / `4.0K` on disk) and `.sha256` (`123` bytes); recorded `[OK]` in `/var/log/nexu-backup.log`.
3. **Simulated accidental data loss:** Deleted the task via `DELETE /api/tasks/6b3258f512f9281633366273`; live API returned `LIVE_TASKS_AFTER_DELETE=0`.
4. **Isolated restore executed:**
   - Checksum passed: `nexu-mongo-nexu_serverrescue-20261228T124125Z.archive.gz: OK`
   - `RESTORE_OK` into `nexu_serverrescue_restore_test`
   - Verified `RESTORED_USERS_COUNT: 1`, `RESTORED_TASKS_COUNT: 1`, `RESTORED_TASK_TITLE: DR backup verification record`
5. **Cleanup:** Dropped `nexu_serverrescue_restore_test` (`RESTORE_TEST_DB_DROPPED_OK`) and removed the temporary seed user (`DR_USER_CLEANUP_DELETED: 1`). External HTTPS `/health` returned `HTTP 200`.

## Log Rotation Fix Note

During dry-run verification on Ubuntu `24.04.5 LTS`, `/var/log` group ownership (`syslog`) caused `logrotate` to skip `/var/log/nexu-backup.log`. Adding `su root syslog` to `scripts/nexu-backup.logrotate` and reinstalling to `/etc/logrotate.d/nexu-backup` resolved it cleanly (`egid` switched to `102`, zero skip errors).
