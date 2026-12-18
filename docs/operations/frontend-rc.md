# Green RC3 on netbox-test

This exception to the [test operations guide](test.md) is only for the Sync
application on netbox-test. Keep the existing Guard, database and schedules.
The ordinary updater still requires a commit reachable from fetched main.

## Reviewed revisions

| Role | Branch | Commit |
| --- | --- | --- |
| Common base | main | `0f5473b9226a6e4569b612c8d043f42b3054c803` |
| Running release and rollback target | codex/green-ui-v1-rc1 | `61bc492dbf80f307a7248cf7f182513dc443f8e1` |
| Git parent of RC3 only | codex/green-ui-v1-rc2 | `727c5b84d3b9ce65325312cb3ba3c6d3284b343a` |
| Target | codex/green-ui-v1-rc3 | `4e7fe2ca361cb57ca83db80c438249b6e676aede` |

RC1 and RC2 each have the common base as their only parent. Install RC3
directly from healthy RC1. RC2 is never an installation target. The updater
checks the target's pinned ancestry and the entire diff against the common
base. Allowed paths are frontend/src/, frontend/e2e/ and docs/frontend.md.
RC3 also changes frontend/tests/green-review.test.mjs and
frontend/tests/onboarding-form.test.mjs.

## Prepare and check

1. Confirm the hostname, clean deployment checkout, current release link and
   running image tags. Keep the timer inactive and schedule worker stopped.
   Check the test UI for active or queued work, including Selectel.
2. In /netbox-sync-test/repo fetch main, both target branches (RC1 and RC3)
   and codex/test-rc3-updater from origin. Verify the expected SHAs. Create
   a separate clean detached worktree at /netbox-sync-test/rc3-tools using
   the independently reviewed updater commit. Preserve the old rc-tools.
3. Select the exact detached RC3 commit in /netbox-sync-test/repo.
   Run the following as root. The live target ref must be readable without
   interaction and match the fetched ref.

```sh
python3 -B /netbox-sync-test/rc3-tools/deploy/update_test.py --allow-rc --commit 4e7fe2ca361cb57ca83db80c438249b6e676aede
```

Require RC_VERIFIED with the expected target, base and FROM, followed by
PREFLIGHT_OK. This checks the running images, HTTPS, target configuration,
Selectel state and installer prerequisites without changing services.
If stopping here, return the clean deployment checkout to the running SHA.

## Activation and recovery

The updater creates no backup. Confirm the recovery point, deployment
approval and fresh UI idle check before adding --apply --idle-confirmed.
The operation pauses Sync and runs the normal installer for the entire
Sync image. Never add --with-guard. Require UPDATE_OK for the exact target.
Verify HTTPS, login, permissions, source details, existing plans and run
history without starting sync. Recheck that scheduling stays off.

For a UI regression with healthy RC3, select the exact detached RC1 commit
in the clean deployment checkout and use the same rc3-tools worktree.
Repeat the read-only check with --allow-rc --commit 61bc492dbf80f307a7248cf7f182513dc443f8e1.
Require FROM to match RC3. Apply only after the same approval and idle
checks. Verify the running RC1 release and repeat acceptance. This returns
application code only. For a failed activation or unhealthy services, record
UPDATE_FAILED_STAGE and PREVIOUS_RELEASE and follow the stage-specific
[recovery guide](test.md). Never restore databases automatically.
