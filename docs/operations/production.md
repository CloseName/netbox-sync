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
