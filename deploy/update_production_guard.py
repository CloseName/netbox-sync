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
    from .guard_update_test import GuardUpdate, GuardUpdateError, marked, PYTHON, MANAGE, compose_identity, resolved_hashes
else:
    from guard_update_test import GuardUpdate, GuardUpdateError, marked, PYTHON, MANAGE, compose_identity, resolved_hashes

SOURCE = Path(__file__).resolve().parents[1]
ROOT = Path('/netbox/containers')
BASE = 'f03068f01339cdd3ca42fa75cfd30f06b1082f12'
# Only the two reviewed Guard modules may differ. New schema releases need a separate procedure.
BEFORE = '10be5d91f150a15c015521b6c716bd355bd06363f3c1bee9a1c0300f68ee48e0'
AFTER = '03c7dc585669c302a2de7dbbd02fa25727ae86be179088322e10eb9ec53e9ed3'
RUNTIME = Path('/run/netbox-sync')
WINDOW = 30 * 60
SYNC_RELEASE = '0a0214f0953c81b78515ece3f844d15020f6d366'


def require(ok, message):
    if not ok:
        raise GuardUpdateError(message)


def run(*args):
    return subprocess.run(args, stdin=subprocess.DEVNULL, capture_output=True, text=True,
                          timeout=900, check=True).stdout.strip()


def check_release(commit, *, pinned=False):
    git = ('git', '-C', str(SOURCE))
    require(re.fullmatch('[a-f0-9]{40}', commit) and run(*git, 'rev-parse', 'HEAD') == commit,
            'CHECKOUT_MISMATCH')
    require(run(*git, 'remote', 'get-url', 'origin') in (
        'https://github.com/CloseName/netbox-sync.git', 'https://github.com/CloseName/netbox-sync',
        'git@github.com:CloseName/netbox-sync.git'), 'UNEXPECTED_ORIGIN')
    require(not run(*git, 'status', '--porcelain', '--untracked-files=all', '--ignored'), 'DIRTY_CHECKOUT')
    run(*git, 'merge-base', '--is-ancestor', commit, 'refs/remotes/origin/main')
    if pinned:
        # The installed Sync already contains the collector. Keep all runtime code at that exact tree.
        run(*git, 'merge-base', '--is-ancestor', SYNC_RELEASE, commit)
        changes = run(*git, 'diff', '--name-only', SYNC_RELEASE, commit, '--', 'deploy/netbox_guard',
                      'deploy/Dockerfile.netbox-guard', 'netbox_sync', 'migrations', 'tools/selectel_audit')
        require(not changes, 'NOT_CODE_ONLY')
        return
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


def workers(expected=None):
    ids = []
    for role in ('bootstrap', 'apply', 'lifecycle'):
        name = 'netbox-sync-' + role + '-worker'
        c = json.loads(run('docker', 'inspect', '--type', 'container', name))[0]
        require(c['State']['Running'] and c['State'].get('Health', {}).get('Status', 'healthy') == 'healthy',
                'WORKER_UNHEALTHY')
        if expected:
            require(c['Config']['Image'] == 'netbox-sync:' + SYNC_RELEASE and c['Image'] == expected,
                    'UNEXPECTED_SYNC_IMAGE')
        mounts = {m['Destination']: m['Source'] for m in c['Mounts'] if m['Type'] == 'bind'}
        require(mounts.get('/run/netbox-sync-lock') == '/run/netbox-sync', 'LOCK_MOUNT_MISMATCH')
        if role == 'bootstrap':
            require(mounts.get('/var/lib/netbox-sync/netbox') == str(ROOT / 'secrets/netbox'), 'STORE_MISMATCH')
        ids.append(c['Id'])
        print(name, c['Image'], flush=True)
    return ids


def check_idle(state):
    _, accounts, timer, flags = state
    require(timer == 'inactive' and flags == ['0','0','0'], 'SCHEDULER_NOT_IDLE')
    require(accounts and all(
        a.get('schedule', {}).get('kind', 'off') == 'off' and a.get('next_run') is None
        and a.get('status') == 'completed' and not a.get('error') and not a.get('lifecycle_pending')
        for a in accounts.values()), 'SELECTEL_NOT_IDLE')


def hold(*, pinned=False, check_only=False):
    release = SYNC_RELEASE if pinned else BASE
    require((ROOT / 'current').resolve(strict=True) == ROOT / 'releases' / release
            and not (ROOT / 'production-update-state').exists(), 'UNEXPECTED_SYNC_RELEASE_OR_OPEN_UPDATE')
    store = ROOT / 'secrets/netbox'
    require(store.resolve(strict=True) == store and RUNTIME.resolve(strict=True) == RUNTIME, 'UNEXPECTED_STORE')
    print('Sync release', release, flush=True)

    def running():
        if not pinned:
            return workers()
        require((ROOT / 'current').resolve(strict=True) == ROOT / 'releases' / release
                and not (ROOT / 'production-update-state').exists(), 'SYNC_RELEASE_CHANGED')
        image = run('docker', 'image', 'inspect', '-f', '{{.Id}}', 'netbox-sync:' + release)
        require(re.fullmatch('sha256:[0-9a-f]{64}', image), 'INVALID_SYNC_IMAGE')
        return workers(image)

    ids = running()
    if check_only:
        check_idle(sync_state())
        print('SYNC_CHECK_OK - no hold acquired')
        return
    with ExitStack() as stack:
        # Match the reconciliation barrier and the worker lock ordering. Refuse contention.
        for path in (RUNTIME / 'apply.lock.reconciliation', RUNTIME / 'apply.lock',
                     store / 'bootstrap.lock'):
            stack.enter_context(exclusive(path))
        if pinned:
            stack.enter_context(exclusive(store / 'selectel/collection.lock'))
        before = sync_state()
        if pinned:
            check_idle(before)
        require(ids == running(), 'WORKER_CHANGED')
        print('SYNC_READY - leave this terminal open', flush=True)
        while True:
            action = input('After GUARD_OK enter RELEASE. Before activation use CANCEL: ').strip()
            if action == 'CANCEL':
                print('SYNC_CANCELLED')
                return
            if action == 'RELEASE':
                try:
                    require(running() == ids and sync_state(finishing=True) == before, 'STATE_CHANGED')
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

    def check_tag(self, revision):
        require(not re.fullmatch('netbox-with-sync-guard:([a-f0-9]{7,64}|base-.*)', self.tag), 'PINNED_TAG')

    def inspect_live(self, revision, fingerprint):
        self.preflight()
        require(self.fingerprint == AFTER and self.native, 'UNEXPECTED_TARGET_OR_NATIVE_MODE')
        image = json.loads(self.run('docker', 'image', 'inspect', self.tag))[0]
        require(image['Id'] == self.old_image and
                image['Config']['Labels'].get('org.opencontainers.image.revision') == revision,
                'UNEXPECTED_LIVE_IMAGE')
        self.check_tag(revision)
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
        self.start_guard()

    def start_guard(self):
        self.compose('up', '-d', '--no-deps', '--no-build', '--force-recreate', '--pull', 'never', '--wait',
                     '--wait-timeout', '300', 'netbox', 'netbox-worker')

    def check_candidate(self):
        check_release(self.commit)

    def check_result(self, previous, after):
        require(after[:3] == previous[:3] and after[3] == self.new_image and after[4:] == previous[4:],
                'POSTCHECK_MISMATCH')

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
            self.check_candidate()
            require(previous == self.inspect_live(BASE, BEFORE), 'RUNTIME_CHANGED')
            print('ACTIVATING - keep Sync held', flush=True)
            self.pause()
            self.activate()
            self.verify()
            after = self.inspect_live(self.commit, AFTER)
            self.check_result(previous, after)
            print('GUARD_OK', self.commit, flush=True)


class PinnedGuard(ProductionGuard):
    """Only replace the two Guard image references in the observed six-file stack."""

    ca_file = None
    services = ('netbox', 'netbox-worker')

    usage_target = '/opt/netbox-sync-guard/netbox_usage'

    @staticmethod
    def _usage_identity(source):
        path = Path(source)
        require(path.is_absolute() and path.parent != path and path.resolve() == path and path.is_dir(),
                'GUARD_USAGE_DIRECTORY_INVALID')
        info = path.stat()
        return source, info.st_dev, info.st_ino

    def _validate_configuration(self, files, containers, config):
        # Only the existing read-only sibling is exempt from the generic mount checks.
        require(len(containers) == len(self.services), 'GUARD_USAGE_SERVICES')
        sources = set()
        remaining = []
        for service, container in zip(self.services, containers):
            mounts = container.get('Mounts', [])
            live = [m for m in mounts if m['Destination'] == self.usage_target]
            declared = [v for v in config['services'][service].get('volumes', [])
                        if v['target'] == self.usage_target]
            if not live and not declared:
                sources.add(None)
                remaining.append(container)
                continue
            require(len(live) == len(declared) == 1, 'GUARD_USAGE_MOUNT_MISMATCH')
            mount, volume = live[0], declared[0]
            source = mount.get('Source')
            require(mount.get('Type') == volume.get('type') == 'bind'
                    and mount.get('RW') is False and volume.get('read_only') is True
                    and isinstance(source, str) and source == volume.get('source'),
                    'GUARD_USAGE_MOUNT_MISMATCH')
            sources.add(self._usage_identity(source))
            remaining.append({**container, 'Mounts': [m for m in mounts if m is not mount]})
        require(len(sources) == 1, 'GUARD_USAGE_SERVICES')
        identity = sources.pop()
        require(getattr(self, 'usage_identity', identity) == identity, 'GUARD_USAGE_CHANGED')
        super()._validate_configuration(files, remaining, config)
        self.usage_identity = identity

    def https(self):
        args = ['curl', '-q', '--noproxy', '*', '--silent', '--show-error', '--max-time', '30',
                '--output', '/dev/null', '--write-out', '%{http_code}']
        if self.ca_file:
            require(self.ca_file.is_absolute() and self.ca_file.is_file(), 'GUARD_CA_FILE_INVALID')
            args.extend(['--cacert', str(self.ca_file)])
        try:
            require(self.run(*args, self.login_url) == '200', 'GUARD_HTTPS_FAILED')
        except subprocess.CalledProcessError as exc:
            raise GuardUpdateError('GUARD_HTTPS_CURL_' + str(exc.returncode)) from None

    def _check_database_container(self, identity, database, service):
        # The DB retains its creation labels when only the web and worker are recreated.
        project, _ = compose_identity(database, self.root)
        labels = database['Config']['Labels']
        require(project == identity[0] == 'netbox' and database['Id'] == self.database
                and labels.get('com.docker.compose.service') == service and database['State']['Running'],
                'GUARD_DATABASE_PROJECT_MISMATCH')
        hashes = resolved_hashes(self.root, project, self.compose('config', '--format', 'json'))
        require(hashes.get(service) and hashes[service] == labels.get('com.docker.compose.config-hash'),
                'GUARD_DATABASE_CONFIG_DRIFT')

    def pin(self, revision):
        return self.root / ('docker-compose.guard-' + revision + '.yml')

    def model(self, command):
        return json.loads(self.run(*command, 'config', '--format', 'json'))

    def check_tag(self, revision):
        names = ('docker-compose.yml', 'docker-compose.override.yml', 'docker-compose.images.yml',
                 'docker-compose.guard.yml', 'docker-compose.usage.yml', self.pin(revision).name)
        paths = [self.root / name for name in names]
        _, files = compose_identity(self.config_containers['netbox'], self.root)
        require(self.tag == 'netbox-with-sync-guard:' + revision
                and files == [p.as_posix() for p in paths]
                and all(p.is_file() and not p.is_symlink() for p in paths), 'UNEXPECTED_PIN')
        for service, c in self.config_containers.items():
            require(c['Config']['Labels'].get('com.docker.compose.service') == service,
                    'UNEXPECTED_SERVICE_LABEL')
        model = self.model(self.command)
        base = self.model(self.command[:-2])
        for service in self.services:
            require(base['services'][service].get('image') != self.tag, 'PIN_NOT_EFFECTIVE')
            base['services'][service]['image'] = self.tag
        require(model == base, 'NON_IMAGE_OVERRIDE')
        if revision == BASE:
            self.target_command = (*self.command[:-1], self.pin(self.commit).as_posix())
            self.target_model = model
            for service in self.services:
                self.target_model['services'][service]['image'] = 'netbox-with-sync-guard:' + self.commit

    def check_destination(self):
        require(not os.path.lexists(self.pin(self.commit)), 'PIN_ALREADY_EXISTS')
        require(not self.run('docker', 'image', 'ls', '-q', 'netbox-with-sync-guard:' + self.commit),
                'TARGET_IMAGE_EXISTS')

    def build(self):
        self.check_destination()
        super().build()

    def check_candidate(self):
        check_release(self.commit, pinned=True)

    def verify_candidate(self):
        if self.usage_identity is not None:
            require(self._usage_identity(self.usage_identity[0]) == self.usage_identity, 'GUARD_USAGE_CHANGED')
        target = self.pin(self.commit)
        require(not target.is_symlink() and target.is_file() and target.read_bytes() == self.pin_content,
                'PIN_CHANGED')
        require(self.model(self.target_command) == self.target_model, 'UNEXPECTED_COMPOSE_CHANGE')
        image = json.loads(self.run('docker', 'image', 'inspect', self.image))[0]
        require(image['Id'] == self.new_image, 'TARGET_IMAGE_CHANGED')

    def pause(self):
        # Called after APPLY and the second full preflight. Never overwrite an existing pin.
        services = {s: {'image': self.image} for s in self.services}
        self.pin_content = (json.dumps({'services': services}, indent=2) + '\n').encode()
        with self.pin(self.commit).open('xb') as output:
            output.write(self.pin_content)
            output.flush()
            os.fsync(output.fileno())
        self.verify_candidate()
        self.check_config_hashes()
        super().pause()

    def activate(self):
        self.verify_candidate()
        self.command = self.target_command
        self.start_guard()

    def check_result(self, previous, after):
        self.verify_candidate()
        require(previous[:2] == after[:2] and after[3] == self.new_image and after[5] == self.target_command,
                'POSTCHECK_MISMATCH')
        old = json.loads(self.run('docker', 'image', 'inspect', previous[2]))[0]
        require(old['Id'] == previous[3], 'PREVIOUS_IMAGE_CHANGED')
        print('Active Guard override', self.pin(self.commit), flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument('role', choices=('sync', 'netbox'))
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--no-backup', action='store_true')
    parser.add_argument('--commit', required=True)
    parser.add_argument('--pinned', action='store_true')
    mode.add_argument('--check-only', action='store_true')
    parser.add_argument('--ca-file', type=Path)
    args = parser.parse_args()
    require(args.pinned or not (args.check_only or args.ca_file), 'PINNED_MODE_REQUIRED')
    require(not args.ca_file or args.role == 'netbox', 'CA_ONLY_ON_NETBOX')
    name = 'netbox-sync' if args.role == 'sync' else 'netbox'
    require(os.geteuid() == 0 and socket.gethostname().split('.')[0] == name and sys.stdin.isatty(),
            'EXPECTED_ROOT_TTY_ON_' + name)
    check_release(args.commit, pinned=args.pinned)
    require(not any(os.environ.get(k) for k in ('DOCKER_HOST', 'DOCKER_CONTEXT', 'COMPOSE_FILE',
                'COMPOSE_PROFILES', 'COMPOSE_ENV_FILES')) and run('docker', 'context', 'show') == 'default',
            'UNEXPECTED_DOCKER_CONTEXT')
    os.chdir(ROOT)
    if args.role == 'sync':
        hold(pinned=args.pinned, check_only=args.check_only)
    elif args.pinned:
        guard = PinnedGuard(run, SOURCE, args.commit)
        guard.ca_file = args.ca_file
        if args.check_only:
            guard.inspect_live(BASE, BEFORE)
            guard.check_destination()
            print('GUARD_CHECK_OK - no activation')
        else:
            guard.apply()
    else:
        ProductionGuard(run, SOURCE, args.commit).apply()


if __name__ == '__main__':
    try:
        main()
    except GuardUpdateError as exc:
        sys.exit('STOP ' + str(exc))
    except (Exception, KeyboardInterrupt) as exc:
        sys.exit('STOP ' + type(exc).__name__ + ' - do not retry an interrupted activation')
