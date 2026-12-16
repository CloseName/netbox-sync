"""Production Guard-only update. No live credentials, Docker or server required."""
from pathlib import Path
import json

import pytest

from deploy import update_production_guard as prod


def test_future_selectel_calendar_preserved():
    row = dict(schedule={"kind": "days"}, next_run=9000, enabled=True)
    assert prod.calendar_state(row, 1000) == ("days", 9000, True)
    assert row == dict(schedule={"kind": "days"}, next_run=9000, enabled=True)
    assert prod.calendar_state(dict(row, enabled=False), 9000) == ("days", 9000, False)
    assert prod.calendar_state({"schedule": {"kind": "off"}, "next_run": 99}, 9000)[0] == "off"


@pytest.mark.parametrize("data", [
    {"status": "running"}, {"lifecycle_pending": True}, {"error": "IMPORT_UNCONFIRMED"},
    {"error": "RUN_INTERRUPTED"}, {"schedule": {"kind": "days"}, "next_run": 1001},
    {"schedule": {"kind": "monthly"}, "next_run": 999}, {"schedule": {"kind": "unknown"}},
])
def test_pending_or_due_blocks(data):
    with pytest.raises(prod.GuardUpdateError):
        prod.calendar_state(data, 1000)


def test_no_backup_mode_never_uses_install_or_resume(monkeypatch):
    calls = []
    def run(*cmd):
        calls.append(cmd)
        return ""
    guard = prod.ProductionGuard(run, Path("."), "a"*40)
    guard.command = ("docker", "compose")
    guard.tag = "netbox-with-sync-guard:live"
    guard.new_image = "sha256:" + "b"*64
    monkeypatch.setattr(guard, "check_config_hashes", lambda: None)
    guard.activate()
    assert calls[0] == ("docker", "image", "tag", guard.new_image, guard.tag)
    assert len(calls) == 2 and calls[-1][-2:] == ("netbox", "netbox-worker")
    assert "--no-deps" in calls[-1] and "--wait" in calls[-1]
    assert "--no-build" in calls[-1] and "never" in calls[-1]


@pytest.mark.parametrize("role", ["sync", "netbox"])
def test_wrappers_require_explicit_mode(role):
    script = Path(__file__).parents[1] / "deploy" / f"update-production-{role}.sh"
    text = script.read_text()
    assert "guard-only" in text and "update_production_guard.py" in text
    assert text.index("guard-only") < text.index("BACKUP=")
    assert "BACKUP=" in text
    if role == "sync":
        assert "resume)" in text


def test_wrong_release_no_build(monkeypatch):
    calls = []
    def run(*cmd):
        calls.append(cmd)
        if "status" in cmd:
            return ""
        if "get-url" in cmd:
            return "https://github.com/CloseName/netbox-sync.git"
        return "a"*40
    monkeypatch.setattr(prod, "run", run)
    with pytest.raises(prod.GuardUpdateError):
        prod.check_release("b"*40)
    assert not any("docker" in c for c in calls)


@pytest.mark.parametrize('diff', ['deploy/netbox_guard/migrations/0004.py', 'netbox_sync/main.py', ''])
def test_release_content_gate(monkeypatch, diff):
    def git(*args):
        if 'get-url' in args:
            return 'git@github.com:CloseName/netbox-sync.git'
        if 'rev-parse' in args:
            return 'a'*40
        if 'diff' in args:
            return 'deploy/netbox_guard/provider_components.py\ndeploy/netbox_guard/selectel_inventory.py' + diff
        return ''
    monkeypatch.setattr(prod, 'run', git)
    if diff:
        with pytest.raises(prod.GuardUpdateError, match='NOT_CODE_ONLY'):
            prod.check_release('a'*40)
    else:
        prod.check_release('a'*40)


@pytest.mark.parametrize('role', ['sync', 'netbox'])
def test_backup_skip_requires_explicit_opt_in(monkeypatch, role):
    monkeypatch.setattr(prod.sys, 'argv', ['guard', role, '--commit', 'a'*40])
    with pytest.raises(SystemExit) as exc:
        prod.main()
    assert exc.value.code == 2


def test_sync_no_scheduling_commands(monkeypatch):
    commands = []
    def run(*cmd):
        commands.append(cmd)
        if cmd[0] == 'systemctl':
            assert cmd[1] == 'show'
            return 'inactive'
        if cmd[1] == 'ps':
            return ''
        if cmd[-1] == prod.RUNS:
            return '0\n1\n0'
        assert cmd[-1] == prod.PROBE
        return json.dumps(['9'*16, {'42': {'schedule': {'kind':'days'}, 'next_run': 123456}}])
    monkeypatch.setattr(prod.time, 'time', lambda: 10000)
    monkeypatch.setattr(prod, 'run', run)
    assert prod.sync_state()[2] == 'inactive'
    assert all(c[1] in ('exec','ps','show') for c in commands)
    compile(prod.PROBE, 'probe', 'exec')
    compile(prod.RUNS, 'runs', 'exec')
    assert "operation='preflight'" in prod.PROBE and 'default_transaction_read_only=on' in prod.RUNS


@pytest.mark.skipif(prod.os.name != 'posix', reason='Linux process locks')
def test_hold_guards_worker_and_releases_on_exit(monkeypatch, tmp_path, capsys):
    import fcntl
    store = tmp_path / 'secrets/netbox'
    store.mkdir(parents=True)
    release = tmp_path / 'releases' / prod.BASE
    release.mkdir(parents=True)
    (tmp_path / 'current').symlink_to(release)
    monkeypatch.setattr(prod, 'ROOT', tmp_path)
    monkeypatch.setattr(prod, 'RUNTIME', tmp_path)
    monkeypatch.setattr(prod, 'workers', lambda: ['id'])
    paths = [store/'bootstrap.lock', tmp_path/'apply.lock', tmp_path/'apply.lock.reconciliation']
    def state(*args, **kwargs):
        for path in paths:
            with path.open('r') as handle, pytest.raises(BlockingIOError):
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return 'idle'
    monkeypatch.setattr(prod, 'sync_state', state)
    monkeypatch.setattr('builtins.input', lambda _: 'RELEASE')
    prod.hold()
    assert 'SYNC_RELEASED' in capsys.readouterr().out
    for path in paths:
        with path.open('r') as handle:
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)


@pytest.mark.parametrize('problem', ['none', 'drift', 'cancel', 'verify', 'other-project', 'busy', 'other-release'])
def test_prod_guard_transaction(monkeypatch, capsys, problem):
    from contextlib import nullcontext
    from deploy import guard_update_test as shared
    monkeypatch.setattr(prod, 'exclusive', lambda p: nullcontext())
    monkeypatch.setattr(prod, 'check_release', lambda c: None)
    monkeypatch.setattr('builtins.input', lambda _: 'no' if problem == 'cancel' else 'APPLY')
    monkeypatch.setattr(Path, 'resolve', lambda self: self)
    digest = '6'*64
    monkeypatch.setattr(shared, 'resolved_hashes', lambda *args: dict.fromkeys(('netbox', 'netbox-worker'), digest))
    old, new = 'sha256:' + '1'*64, 'sha256:' + '2'*64
    release, tag = 'b'*40, 'netbox-with-sync-guard:live'
    current, events = old, []
    project = '/netbox/containers' if problem != 'other-project' else '/netbox-test'
    def container(name):
        labels = {'com.docker.compose.project.working_dir': project,
                  'com.docker.compose.project': 'prod', 'com.docker.compose.config-hash': digest,
                  'com.docker.compose.project.config_files': project + '/compose.yml'}
        return dict(Id=name, Image=current, Config=dict(Image=tag, Labels=labels), State=dict(Running=True), Mounts=[])
    def run(*args):
        nonlocal current
        assert not set(args).intersection({'pg_dump','tar','configure_selectel_cleanup','systemctl'})
        if 'migrate' in args:
            assert '--check' in args
        if args[:2] == ('docker','inspect'):
            return json.dumps([container(name) for name in args[2:]])
        if args[:3] == ('docker','image','inspect'):
            value = new if args[-1].endswith(release) or args[-1] == new else current
            rev = release if value == new else prod.BASE
            if problem == 'other-release':
                rev = '9'*40
            return json.dumps([dict(Id=value, Config=dict(Labels={'org.opencontainers.image.revision':rev}))])
        if '--hash' in args:
            return args[-1] + ' ' + digest
        if 'config' in args:
            services = {'netbox':dict(image=tag,env_file=[{'path':project+'/netbox.env'}]),
                        'netbox-worker':dict(image=tag), 'postgres':{}}
            return json.dumps({'services':services})
        if 'ps' in args:
            return '\n'.join(args[args.index('-q')+1:])
        if 'shell' in args and 'PROD:' in args[-1]:
            return 'PROD:' + json.dumps(['9'*16,problem == 'busy'])
        if 'shell' in args:
            return 'GUARD_DB:' + json.dumps(dict(HOST='postgres',NAME='netbox',USER='netbox',NATIVE=True))
        if args[0] == 'curl':
            assert args[-1] == 'https://netbox.indeed-id.hq/login/'
            return '503' if problem == 'verify' and current == new else '200'
        if 'sync_guard_release_check' in args:
            fp = prod.AFTER if current == new else prod.BEFORE
            assert args[-1] == fp
            return 'GUARD_CHECK:' + json.dumps(dict(fingerprint=fp,selectel_protocol=1,native_reconcile=True))
        if args[:2] == ('docker','build'):
            events.append('build')
            if problem == 'drift':
                current = new
        if args[:2] == ('docker','run'):
            return 'GUARD_IMAGE:' + json.dumps(dict(fingerprint=prod.AFTER))
        if 'stop' in args:
            events.append('stop')
        if 'tag' in args and args[-1] == tag:
            current = args[-2]
        if 'up' in args:
            events.append('up')
            assert args[-2:] == ('netbox','netbox-worker') and '--no-deps' in args
        return ''
    guard = prod.ProductionGuard(run, Path(__file__).parents[1], release)
    if problem == 'none':
        guard.apply()
        assert 'GUARD_OK' in capsys.readouterr().out
    else:
        with pytest.raises(prod.GuardUpdateError):
            guard.apply()
        assert 'GUARD_OK' not in capsys.readouterr().out
    if problem in ('none','verify'):
        assert events == ['build','stop','up']
    else:
        assert 'stop' not in events
