# Production operations

The test updater never targets production. For the limited Guard update below,
verify the two-host topology before confirming activation.

The operator reports working production and two servers described as NetBox and
NetBoxCE. The exact role mapping, Sync host, current releases, paths, Compose
projects, database placement and backup/recovery state are NOT established by
this runbook. A production UI at `netbox.indeed-id.hq` and its `esxi_events` field
were shown on 22 October 2026; that is not authorization or a fresh infrastructure
inventory. Do not infer SSH targets from that URL.

Before proposing production commands, collect read-only, secret-free evidence:

1. Identify each server's role and which Sync writes to which NetBox URL/Guard instance.
2. Record running image tags/IDs, current release, Compose working-directory labels,
   ingress mode and service ownership. Check configuration without disclosing tokens.
3. Establish current schedule/worker state, running or pending jobs, maintenance window,
   backup procedure and restore capability for each database and configuration set.
4. Compare the reviewed release and migrations with the installed version. Decide
   separately whether Sync, Guard or NetBox itself needs updating. Do not update
   both merely because the repository contains both components.
5. Record successful test acceptance for that release and obtain explicit authorization
   for the concrete production change and any subsequent schedule resumption.

The full [two-host procedure](../production-two-host-update.md) is a reference for
its recorded topology, not evidence that its host/path assumptions apply now.
Its resume step activates schedules. Do not execute it as a generic update recipe.

Rollback must account for database migrations and any completed writes. An image
downgrade alone is not data rollback. Preserve failed-run evidence and backups;
never automatically restore a live database or replay an uncertain import.

## Guard-only update without a new backup

For the reviewed cloud-gate change from f03068f, use the same clean, pinned
main checkout on each host. The Guard content fingerprints and allowed Git
diff are explicit. A different application change or migration requires its own
review. Keep the existing Sync release. No install, schema preparation, import,
schedule edits, timer activation or automatic rollback is performed.

Use two interactive root terminals during an idle maintenance window. Check
the existing recovery procedure before choosing to skip the backup. Confirm
no concurrent operators or manual jobs. NetBox web and worker will restart.
Run from the checkout root with RELEASE set to the full reviewed main SHA.
Fetch origin/main and verify HEAD and ancestry before executing the scripts.

1. On netbox-sync run
   `bash deploy/update-production-sync.sh guard-only --no-backup --commit "$RELEASE"`.
   Wait for SYNC_READY. Keep this terminal open. The process holds the normal
   reconciliation, apply and bootstrap locks. Provider control is temporarily
   unavailable and a deferred calendar tick may log a busy warning. It checks
   the actual target with an authenticated Guard GET. It refuses pending or
   uncertain work and enabled Selectel runs due within 30 minutes. A future
   calendar is preserved, including its next run. Existing schedules still
   apply after release. Finish well before the earliest displayed UTC time.
2. On netbox run
   `bash deploy/update-production-netbox.sh guard-only --no-backup --commit "$RELEASE"`.
   Compare the displayed Guard identifiers, check the first process is still
   waiting and confirm with APPLY. This is operator coordination across hosts.
   The NetBox host cannot prove that the remote lock is still held.
3. After GUARD_OK with the approved SHA, enter RELEASE in the first terminal.
   Expect SYNC_RELEASED after the checks. Never run the legacy resume step
   for this mode. Deployment does not confirm a new import.

Before ACTIVATING, a failed or cancelled NetBox command can leave a staged
image, but the live services have not been stopped. Once that process exits,
enter CANCEL in the first terminal. After ACTIVATING, preserve the output and
keep the hold during incident review. Do not retry blindly, run resume or
reboot. A terminated hold releases its locks. If it disconnects, stop before
confirming or assess the already started activation immediately. The old
image is retained locally. It cannot restore changed database contents.

## Guard on a pinned NetBox stack after the collector update

Use this path only for Sync 0a0214f and Guard f03068f. Both hosts need the
same reviewed main checkout with the updater change. Set RELEASE to its
full, verified Git commit. The published Guard code and both overlays must
still match 0a0214f. Never run plain Compose, legacy pause/resume, or the
mutable-tag update against this stack.

The pinned updater recognizes these existing external binds only.

| Role | Container destination | Source and access |
| --- | --- | --- |
| usage | `/opt/netbox-sync-guard/netbox_usage` | Read-only directory |
| logs | `/var/log/netbox-usage` | Writable directory for usage logs only, requires usage |
| ca | One `/etc/netbox/ca/<name>.crt` directly under the CA directory | Read-only regular file |

Each present role must have one matching bind in Docker and Compose on both
services, with the same canonical source, target and access mode. No source
paths are inferred or created by preflight. The log directory must be separate
from the read-only sources. The updater rechecks source identity and certificate
metadata during activation. Appending logs is allowed. The CA bind does not
configure host HTTPS trust or establish certificate validity.

On failure, review all `GUARD_MOUNT <service> <role> <reason>` lines together.
An `other` row denotes an unrecognized external source or protected target.
Inspect the running mounts and ordered Compose files locally. Do not send raw
inspect/config output, remove overrides or relax checks. Other Guard mounts
and unrecognized external binds remain blocked. Repeat both prechecks from the
same fresh checkout after changing updater revisions.

The two read-only checks below acquire no hold. Compare the Guard IDs.
Check-only must be requested explicitly. No backup is created in either
mode. Use the recovery, idle-window and acceptance prerequisites above.

On netbox-sync run

```sh
bash deploy/update-production-sync.sh guard-only --pinned --check-only --commit "$RELEASE"
```

On netbox run

```sh
bash deploy/update-production-netbox.sh guard-only --pinned --check-only --commit "$RELEASE"
```

If NetBox uses an internal issuer outside the system store, add
`--ca-file "$NETBOX_CA_VERIFY"` to both NetBox commands. Use an approved
absolute PEM trust bundle path. A failed TLS check stops processing.

The Sync host must report SYNC_CHECK_OK. Its timer must be inactive, scheduled
sources zero, and all Selectel calendars off with settled runs. NetBox must
report GUARD_CHECK_OK. These checks do not authorize a restart. After the
operator confirms the window and recovery plan, run in separate terminals.

1. On netbox-sync run
   `bash deploy/update-production-sync.sh guard-only --pinned --no-backup --commit "$RELEASE"`.
   Keep the terminal at SYNC_READY. This mode also holds the collection lock.
2. On netbox run
   `bash deploy/update-production-netbox.sh guard-only --pinned --no-backup --commit "$RELEASE"`.
   Compare the Guard ID and confirm that the Sync hold is still active before
   typing APPLY. No old tag or override is replaced. Only web and worker
   restart. A pending job, config drift, changed DB identity, existing target
   tag or existing destination file stops the update.
3. Follow the GUARD_OK / RELEASE and incident rules above. If cancelled after
   the build, keep the staged image for review. A new attempt with the same
   target tag is intentionally blocked. Never automatically delete it.

Record the active file list from both container labels. Keep the explicit
project netbox and ordered files docker-compose.yml, docker-compose.override.yml,
docker-compose.images.yml, docker-compose.guard.yml, docker-compose.usage.yml,
and docker-compose.guard-<release>.yml in future operations. The default
Compose file selection can differ. The database retains its creation labels,
so its service hash, container ID, project and directory are checked independently.
This updater does not rewrite .env or external launch scripts. Reconcile any
separate deployment automation before its next run. Keep both pins and images
for recovery. An application rollback requires verifying the same DB and
unchanged schema, a fresh idle hold and a separately approved restart of only
the two Guard services using the previous explicit six files. Recheck HTTPS,
Guard identity and fingerprint before releasing the hold. No automatic import
or database rollback is performed.
