# Test-only frontend candidate

This is a narrow exception to the merged-release rule in the
[test operations guide](test.md). The normal path still checks ancestry in
fetched main. The new mode cannot change Guard or run provider diagnostics.
It is never used for production.

## Review and preparation

- Use the ordinary release process to install and accept the reviewed base
  `0f5473b9226a6e4569b612c8d043f42b3054c803` with matching Guard.
  Keep schedules off, including Selectel. Follow the [backup guide](../backup-restore.md)
  before maintenance. A Sync bundle excludes the external NetBox database,
  which needs its own recovery point before Guard changes.
- Use a separate, clean, detached worktree for the independently reviewed
  updater commit. Keep it outside the release source. Preserve existing
  worktrees and local changes. Do not execute a moving branch as the updater.
- Fetch main and the candidate branch from origin. In the regular deployment
  checkout, select the exact detached candidate
  `61bc492dbf80f307a7248cf7f182513dc443f8e1` from
  `codex/green-ui-v1-rc1`. The updater worktree stays unchanged.

## Acceptance

Run the saved updater from the tools worktree with `--allow-rc --commit <candidate-sha>`
and no apply flag first. The exact branch, base and candidate are pinned in
the updater. The fetched and live branch tips must agree with the pin.
The Git remote must allow non-interactive reads. A single commit directly
on the accepted base may change only `frontend/src/`, `frontend/e2e/` and
`docs/frontend.md`. A changed branch or base requires a new review.

The normal host, clean checkout, target, idle scheduler, Selectel and
installer checks still apply. The updater also verifies the running base
images and HTTPS. Require `RC_VERIFIED` and `PREFLIGHT_OK` before proceeding.
After approval and a fresh UI check for active and queued work, repeat the
same invocation with `--apply --idle-confirmed`. The checks run again before
services pause. Require `UPDATE_OK` for the expected SHA, then check login,
permissions, sources, history and existing plans without starting writes.

## Return to the accepted base

For a UI regression after successful activation, select the exact accepted
base in the deployment checkout. Use the normal Sync-only preflight and
approved update, omitting both `--allow-rc` and `--with-guard`. Check the
running version, HTTPS, schedules and UI again. This returns the application
code only. If activation failed, first use the stage-specific recovery guide
in [test operations](test.md). Never restore databases automatically.
