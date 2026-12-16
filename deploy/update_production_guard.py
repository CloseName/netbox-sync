"""Two-host, code-only Guard update. No install, data migration, backup or schedule edits."""
import argparse
from contextlib import contextmanager, ExitStack
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time

if __package__:
    from .guard_update_test import GuardUpdate, GuardUpdateError, marked, PYTHON, MANAGE
else:
    from guard_update_test import GuardUpdate, GuardUpdateError, marked, PYTHON, MANAGE

SOURCE = Path(__file__).resolve().parents[1]
ROOT = Path('/netbox/containers')
BASE = 'f03068f01339cdd3ca42fa75cfd30f06b1082f12'
# Only the two reviewed Guard modules may differ. New schema releases need a separate procedure.
BEFORE = '10be5d91f150a15c015521b6c716bd355bd06363f3c1bee9a1c0300f68ee48e0'
AFTER = '03c7dc585669c302a2de7dbbd02fa25727ae86be179088322e10eb9ec53e9ed3'
RUNTIME = Path('/run/netbox-sync')
WINDOW = 30 * 60


def require(ok, message):
    if not ok:
        raise GuardUpdateError(message)


def run(*args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, text=True,
                          timeout=900, check=True).stdout.strip()


def check_release(commit):
    git = ('git', '-C', str(SOURCE))
    require(re.fullmatch('[a-f0-9]{40}', commit) and run(*git, 'rev-parse', 'HEAD') == commit,
            'CHECKOUT_MISMATCH')
    require(run(*git, 'remote', 'get-url', 'origin') in (
        'https://github.com/CloseName/netbox-sync.git', 'https://github.com/CloseName/netbox-sync',
        'git@github.com:CloseName/netbox-sync.git'), 'UNEXPECTED_ORIGIN')
    require(not run(*git, 'status', '--porcelain', '--untracked-files=all', '--ignored'), 'DIRTY_CHECKOUT')
    run(*git, 'merge-base', '--is-ancestor', commit, 'refs/remotes/origin/main')
    changes = run(*git, 'diff', '--name-only', BASE, commit, '--', 'deploy/netbox_guard',
                  'deploy/Dockerfile.netbox-guard', 'netbox_sync', 'migrations')
    require(changes.splitlines() == ['deploy/netbox_guard/provider_components.py',
                                     'deploy/netbox_guard/selectel_inventory.py'], 'NOT_CODE_ONLY')


@contextmanager
def exclusive(path):
    import fcntl
    fd = os.open(path, os.O_RDONLY if path == ROOT else os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise GuardUpdateError('BUSY_' + path.name) from None
        yield
    finally:
        os.close(fd)


# Read only the non-secret fields needed for scheduling. Use the installed authenticated
# GET to check the pinned instance and readiness without exporting secrets or collecting.
PROBE = """
from netbox_sync.bootstrap_state import runtime_netbox
from netbox_sync.selectel_control import read
from netbox_sync.selectel_runner import child
from netbox_sync.selectel_recovery import compatible
from pathlib import Path
import os, json, hashlib, uuid
root = Path('/var/lib/netbox-sync/netbox')
url, _ = runtime_netbox(root/'bootstrap.json', 'read')
if url.rstrip('/') != 'https://netbox.indeed-id.hq':
    raise SystemExit(2)
instance = str(uuid.UUID(os.environ['NETBOX_SYNC_GUARD_INSTANCE']))
base = root/'selectel'
rows = {}
for path in base.glob('*.json'):
    if not path.stem.isdigit():
        continue
    a = read(path)
    if a.get('deleted'):
        continue
    rows[path.stem] = {k:a[k] for k in ('status','schedule','enabled','next_run','error','lifecycle_pending') if k in a}
if not compatible(child(dict(operation='preflight', url=url, guard_instance=instance,
                             token=read(base/'netbox-token.json')['token']), 90)):
    raise SystemExit(3)
print(json.dumps([hashlib.sha256(instance.encode()).hexdigest()[:16], rows]))
"""
RUNS = """
import os, psycopg
from psycopg import sql
for key, queries in [
 ('APPLY_REGISTRY', ["SELECT EXISTS (SELECT 1 FROM {}.source_operations WHERE status='RUNNING')",
                     "SELECT EXISTS (SELECT 1 FROM {}.sources WHERE enabled AND sync_enabled)"]),
 ('RUN_WRITER', ["SELECT EXISTS (SELECT 1 FROM {}.blocking_sync_runs WHERE status IN ('RUNNING','OUTCOME_UNCERTAIN','PARTIALLY_APPLIED'))"])]:
    with psycopg.connect(os.environ['NETBOX_SYNC_'+key+'_DSN'], connect_timeout=4,
                         options='-c default_transaction_read_only=on -c statement_timeout=5000') as c:
        for query in queries:
            value = c.execute(sql.SQL(query).format(sql.Identifier(os.environ['NETBOX_SYNC_REGISTRY_SCHEMA']))).fetchone()[0]
            print(int(value))
"""


def calendar_state(row, now, window=WINDOW):
    require(row.get('status') not in ('running', 'pending', 'queued') and not row.get('lifecycle_pending')
            and row.get('error') not in ('RUN_INTERRUPTED', 'IMPORT_UNCONFIRMED'), 'SELECTEL_BUSY_OR_UNCONFIRMED')
    kind = row.get('schedule', {}).get('kind', 'off')
    due, enabled = row.get('next_run'), row.get('enabled', True)
    require(kind in ('days', 'monthly', 'dates', 'off') and type(enabled) is bool, 'INVALID_CALENDAR')
    if due is not None:
        require(type(due) in (float, int) and math.isfinite(due), 'INVALID_NEXT_RUN')
        if enabled and kind != 'off':
            require(due > now + window, 'SELECTEL_DUE_WITHIN_30_MIN' if window else 'SELECTEL_NOW_DUE')
    return kind, due, enabled


def sync_state(*, finishing=False):
    timer, service = (run('systemctl', 'show', '-p', 'ActiveState', '--value', 'netbox-sync.' + unit)
                      for unit in ('timer', 'service'))
    require(timer in ('active', 'inactive') and service == 'inactive', 'SCHEDULER_BUSY')
    require(not run('docker', 'ps', '-q', '--filter', 'label=com.docker.compose.service=netbox-sync-scheduler'),
            'SCHEDULER_RUNNING')
    try:
        flags = run('docker', 'exec', 'netbox-sync-apply-worker', 'python', '-B', '-c', RUNS).splitlines()
    except subprocess.CalledProcessError:
        raise GuardUpdateError('SYNC_DATABASE_CHECK_FAILED') from None
    require(flags in (['0', '0', '0'], ['0', '1', '0']), 'RUN_PENDING_OR_UNCONFIRMED')
    require(flags[1] == '0' or timer == 'inactive', 'SOURCE_SCHEDULING_ACTIVE')
    try:
        instance, accounts = json.loads(run('docker', 'exec', '-u', '0', 'netbox-sync-bootstrap-worker',
                                             'python', '-B', '-c', PROBE))
    except subprocess.CalledProcessError:
        raise GuardUpdateError('GUARD_GET_OR_ACCOUNT_CHECK_FAILED') from None
    require(re.fullmatch('[0-9a-f]{16}', instance) and accounts, 'UNEXPECTED_GUARD_OR_ACCOUNT')
    print('Guard', instance, 'timer', timer, 'scheduled sources', flags[1], flush=True)
    for account, row in accounts.items():
        require(re.fullmatch('[0-9]{1,20}', account), 'INVALID_ACCOUNT')
        due = row.get('next_run')
        stamp = datetime.fromtimestamp(due, timezone.utc).isoformat() if due is not None else '-'
        print('Selectel', account, 'enabled', row.get('enabled', True), 'next UTC', stamp, flush=True)
        calendar_state(row, time.time(), 0 if finishing else WINDOW)
    return instance, accounts, timer, flags


def workers():
    ids = []
    for role in ('bootstrap', 'apply', 'lifecycle'):
        name = 'netbox-sync-' + role + '-worker'
        c = json.loads(run('docker', 'inspect', '--type', 'container', name))[0]
        require(c['State']['Running'] and c['State'].get('Health', {}).get('Status', 'healthy') == 'healthy',
                'WORKER_UNHEALTHY')
        mounts = {m['Destination']: m['Source'] for m in c['Mounts'] if m['Type'] == 'bind'}
        require(mounts.get('/run/netbox-sync-lock') == '/run/netbox-sync', 'LOCK_MOUNT_MISMATCH')
        if role == 'bootstrap':
            require(mounts.get('/var/lib/netbox-sync/netbox') == str(ROOT / 'secrets/netbox'), 'STORE_MISMATCH')
        ids.append(c['Id'])
        print(name, c['Image'], flush=True)
    return ids


def hold():
    require((ROOT / 'current').resolve(strict=True) == ROOT / 'releases' / BASE
            and not (ROOT / 'production-update-state').exists(), 'UNEXPECTED_SYNC_RELEASE_OR_OPEN_UPDATE')
    store = ROOT / 'secrets/netbox'
    require(store.resolve(strict=True) == store and RUNTIME.resolve(strict=True) == RUNTIME, 'UNEXPECTED_STORE')
    print('Sync release', BASE, flush=True)
    ids = workers()
    with ExitStack() as stack:
        # Match the reconciliation barrier and the worker lock ordering. Refuse contention.
        for path in (RUNTIME / 'apply.lock.reconciliation', RUNTIME / 'apply.lock',
                     store / 'bootstrap.lock'):
            stack.enter_context(exclusive(path))
        before = sync_state()
        require(ids == workers(), 'WORKER_CHANGED')
        print('SYNC_READY - leave this terminal open', flush=True)
        while True:
            action = input('After GUARD_OK enter RELEASE. Before activation use CANCEL: ').strip()
            if action == 'CANCEL':
                print('SYNC_CANCELLED')
                return
            if action == 'RELEASE':
                try:
                    require(workers() == ids and sync_state(finishing=True) == before, 'STATE_CHANGED')
                    break
                except (Exception, KeyboardInterrupt):
                    print('STOP recheck failed. Hold retained. Check services before release.', flush=True)
    print('SYNC_RELEASED')


class ProductionGuard(GuardUpdate):
    root = ROOT
    login_url = 'https://netbox.indeed-id.hq/login/'

    def manage(self, *args):
        return self.run('docker', 'exec', '-e',
                        'PGOPTIONS=-c default_transaction_read_only=on -c lock_timeout=2000 -c statement_timeout=15000',
                        'netbox', PYTHON, '-B', MANAGE, *args)

    def inspect_live(self, revision, fingerprint):
        self.preflight()
        require(self.fingerprint == AFTER and self.native, 'UNEXPECTED_TARGET_OR_NATIVE_MODE')
        image = json.loads(self.run('docker', 'image', 'inspect', self.tag))[0]
        require(image['Id'] == self.old_image and
                image['Config']['Labels'].get('org.opencontainers.image.revision') == revision,
                'UNEXPECTED_LIVE_IMAGE')
        require(not re.fullmatch('netbox-with-sync-guard:([a-f0-9]{7,64}|base-.*)', self.tag), 'PINNED_TAG')
        for service, c in self.config_containers.items():
            require(c['State'].get('Health', {}).get('Status', 'healthy') == 'healthy'
                    and self.compose('ps', '-q', service) == c['Id'], 'COMPOSE_SERVICE_MISMATCH')
        report = marked(self.manage('sync_guard_release_check', '--expected', fingerprint), 'GUARD_CHECK:')
        require(report['fingerprint'] == fingerprint and report['selectel_protocol'] == 1
                and report['native_reconcile'] is True, 'IMPORTER_NOT_READY')
        state = marked(self.manage('shell', '-c',
            "import hashlib,json; from netbox_guard.models import GuardIdentity; from core.models import Job; "
            "print('PROD:'+json.dumps([hashlib.sha256(str(GuardIdentity.objects.get(pk=1).identifier).encode()).hexdigest()[:16],"
            "Job.objects.filter(status__in=['pending','enqueued','running']).exists()]))"), 'PROD:')
        require(re.fullmatch('[a-f0-9]{16}', state[0]) and (revision != BASE or state[1] is False), 'JOBS_PENDING')
        print('Guard', state[0], 'image', self.old_image, flush=True)
        return state[0], self.database, self.tag, self.old_image, self.config_hashes.copy(), self.command

    def activate(self):
        self.check_config_hashes()
        self.run('docker', 'image', 'tag', self.new_image, self.tag)
        self.compose('up', '-d', '--no-deps', '--no-build', '--force-recreate', '--pull', 'never', '--wait',
                     '--wait-timeout', '300', 'netbox', 'netbox-worker')

    def apply(self):
        with exclusive(ROOT):
            previous = self.inspect_live(BASE, BEFORE)
            print('Building Guard from', self.commit, flush=True)
            self.build()
            built = json.loads(self.run('docker', 'image', 'inspect', self.new_image))[0]
            require(built['Config']['Labels'].get('org.opencontainers.image.revision') == self.commit,
                    'IMAGE_REVISION_MISMATCH')
            require(input('Check SYNC_READY, same Guard ID, idle window and recovery plan. '
                          'Restart NetBox WITHOUT backup? Type APPLY: ').strip() == 'APPLY', 'CANCELLED')
            check_release(self.commit)
            require(previous == self.inspect_live(BASE, BEFORE), 'RUNTIME_CHANGED')
            print('ACTIVATING - keep Sync held', flush=True)
            self.pause()
            self.activate()
            self.verify()
            after = self.inspect_live(self.commit, AFTER)
            require(after[:3] == previous[:3] and after[3] == self.new_image and after[4:] == previous[4:],
                    'POSTCHECK_MISMATCH')
            print('GUARD_OK', self.commit, flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('role', choices=('sync', 'netbox'))
    parser.add_argument('--no-backup', action='store_true', required=True)
    parser.add_argument('--commit', required=True)
    args = parser.parse_args()
    name = 'netbox-sync' if args.role == 'sync' else 'netbox'
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == name and sys.stdin.isatty(),
            'EXPECTED_ROOT_TTY_ON_' + name)
    check_release(args.commit)
    require(not any(os.environ.get(k) for k in ('DOCKER_HOST', 'DOCKER_CONTEXT', 'COMPOSE_FILE',
                'COMPOSE_PROFILES', 'COMPOSE_ENV_FILES')) and run('docker', 'context', 'show') == 'default',
            'UNEXPECTED_DOCKER_CONTEXT')
    os.chdir(ROOT)
    if args.role == 'sync':
        hold()
    else:
        ProductionGuard(run, SOURCE, args.commit).apply()


if __name__ == '__main__':
    try:
        main()
    except GuardUpdateError as exc:
        sys.exit('STOP ' + str(exc))
    except (Exception, KeyboardInterrupt) as exc:
        sys.exit('STOP ' + type(exc).__name__ + ' - do not retry an interrupted activation')
