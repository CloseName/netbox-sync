from pathlib import Path
import json
from contextlib import nullcontext

import pytest

from deploy import update_production_guard as prod
from deploy import guard_update_test as shared


USAGE = '/opt/netbox-sync-guard/netbox_usage'


@pytest.fixture
def usage_stack(tmp_path):
    root = tmp_path.resolve() / 'stack'
    root.mkdir()
    external = root.parent / 'usage'
    external.mkdir()
    guard = prod.PinnedGuard(prod.run, root, 'a'*40)
    guard.root = root
    containers = [{'Mounts': [dict(Destination=USAGE, Type='bind', Source=str(external), RW=False)]}
                  for _ in guard.services]
    config = {'services': {s: {'volumes': [dict(type='bind', source=str(external), target=USAGE, read_only=True)]}
                           for s in guard.services}}
    return guard, containers, config, external


LOG = '/var/log/netbox-usage'
CA = '/etc/netbox/ca/example-DC-CA.crt'


def add_mount(stack, dest, source, writable=False):
    guard, containers, config, _ = stack
    for service, c in zip(guard.services, containers):
        c['Mounts'].append(dict(Destination=dest, Type='bind', Source=str(source), RW=writable))
        volume = dict(type='bind', source=str(source), target=dest)
        if not writable:  # Compose omits false defaults in config JSON.
            volume['read_only'] = True
        config['services'][service]['volumes'].append(volume)


@pytest.fixture
def pinned_stack(usage_stack):
    external = usage_stack[3]
    logs = external.parent / 'logs'
    logs.mkdir()
    cert = external.parent / 'test.crt'
    cert.write_text('fixture')
    add_mount(usage_stack, LOG, logs, writable=True)
    add_mount(usage_stack, CA, cert)
    return usage_stack


def test_pinned_three_binds(pinned_stack):
    guard, containers, config, external = pinned_stack
    containers[1]['Mounts'].reverse()
    original = json.dumps([containers, config])
    guard._validate_configuration([], containers, config)
    (external.parent / 'logs' / 'log').touch()
    guard._validate_configuration([], containers, config)
    assert json.dumps([containers, config]) == original
    assert not guard.config_paths
    with pytest.raises(prod.GuardUpdateError, match='GUARD_MOUNT_OUTSIDE_ROOT'):
        prod.ProductionGuard(prod.run, guard.root, guard.commit)._validate_configuration(
            [], [{'Mounts': [containers[0]['Mounts'][1]]}], config)


@pytest.mark.parametrize('case', ['runtime-mode', 'compose-mode', 'wrong-kind', 'other-source', 'missing-live',
                                  'missing-declared', 'duplicate', 'split', 'non-bind', 'asymmetric',
                                  'noncanonical', 'alias', 'replaced', 'removed-both'])
@pytest.mark.parametrize('index', [1, 2], ids=['logs', 'ca'])
def test_pinned_extra_bind_drift(pinned_stack, index, case):
    guard, containers, config, external = pinned_stack
    mounts = containers[1]['Mounts']
    volumes = config['services']['netbox-worker']['volumes']
    m, v = mounts[index], volumes[index]
    source = Path(m['Source'])
    if case == 'runtime-mode':
        m['RW'] = not m['RW']
    elif case == 'compose-mode':
        v['read_only'] = m['RW']
    elif case == 'wrong-kind':
        m['Source'] = v['source'] = containers[0]['Mounts'][3-index]['Source']
    elif case == 'other-source':
        v['source'] = str(external)
    elif case == 'missing-live':
        mounts.pop(index)
    elif case == 'missing-declared':
        volumes.pop(index)
    elif case == 'duplicate':
        mounts.append(m)
        volumes.append(v)
    elif case == 'split':
        other = external.parent / 'other'
        if index == 1:
            other.mkdir()
        else:
            other.touch()
        m['Source'] = v['source'] = str(other)
    elif case == 'non-bind':
        m['Type'] = v['type'] = 'volume'
    elif case == 'asymmetric':
        mounts.pop(index)
        volumes.pop(index)
    elif case == 'noncanonical':
        m['Source'] = v['source'] = str(external / '..' / source.name)
    elif case == 'alias':
        m['Destination'] = v['target'] = m['Destination'] + '/child'
    elif case == 'replaced':
        guard._validate_configuration([], containers, config)
        source.rename(external.parent / 'old')
        if index == 1:
            source.mkdir()
        else:
            source.touch()
        with pytest.raises(prod.GuardUpdateError, match='CHANGED'):
            guard.verify_candidate()
    else:
        guard._validate_configuration([], containers, config)
        for service, c in zip(guard.services, containers):
            c['Mounts'].pop(index)
            config['services'][service]['volumes'].pop(index)
    with pytest.raises(prod.GuardUpdateError):
        guard._validate_configuration([], containers, config)


@pytest.mark.parametrize('target', [CA + '.bak', '/etc/netbox/ca/nested/a.crt', '/etc/netbox/ca/second.crt',
                                    '/etc/netbox/ca', LOG + '-extra', '/var/log', '/opt', '/var/run/docker.sock'])
def test_pinned_unknown_targets_are_not_granted_by_compose_match(pinned_stack, target):
    guard, containers, config, external = pinned_stack
    add_mount(pinned_stack, target, external.parent / 'test.crt')
    with pytest.raises(prod.GuardUpdateError):
        guard._validate_configuration([], containers, config)


def test_pinned_mount_report_groups_failures_without_values(pinned_stack, capsys):
    guard, containers, config, external = pinned_stack
    containers[0]['Mounts'][1]['RW'] = False
    containers[1]['Mounts'][2]['RW'] = True
    add_mount(pinned_stack, '/private-target', external)
    with pytest.raises(prod.GuardUpdateError, match='GUARD_MOUNT'):
        guard._validate_configuration([], containers, config)
    output = capsys.readouterr().out
    assert 'netbox logs mode' in output and 'netbox-worker ca mode' in output
    assert output.count('other outside_root') == 2
    assert all(value not in output for value in (str(external), '/private-target', CA, 'fixture'))


def test_pinned_logs_cannot_alias_readonly_source(pinned_stack):
    guard, containers, config, external = pinned_stack
    for service, c in zip(guard.services, containers):
        c['Mounts'][1]['Source'] = str(external)
        config['services'][service]['volumes'][1]['source'] = str(external)
    with pytest.raises(prod.GuardUpdateError):
        guard._validate_configuration([], containers, config)


def test_pinned_certificate_cannot_change_in_place(pinned_stack):
    guard, containers, config, external = pinned_stack
    guard._validate_configuration([], containers, config)
    (external.parent / 'test.crt').write_text('new content')
    with pytest.raises(prod.GuardUpdateError, match='CHANGED'):
        guard.verify_candidate()


def test_pinned_ordinary_mount_keeps_local_validation(pinned_stack):
    guard, containers, config, _ = pinned_stack
    local = guard.root / 'config'
    local.mkdir()
    add_mount(pinned_stack, '/etc/netbox/config', local)
    guard._validate_configuration([], containers, config)
    assert guard.config_paths == {str(local)}


def test_pinned_certificate_symlink_rejected_even_on_both_services(usage_stack):
    external = usage_stack[3]
    cert = external.parent / 'cert'
    cert.touch()
    link = external.parent / 'alias'
    try:
        link.symlink_to(cert)
    except OSError:
        pytest.skip('Creating a symlink is unavailable')
    add_mount(usage_stack, CA, link)
    guard, containers, config, _ = usage_stack
    with pytest.raises(prod.GuardUpdateError):
        guard._validate_configuration([], containers, config)


def test_pinned_logs_need_usage(usage_stack):
    guard, containers, config, external = usage_stack
    for service, c in zip(guard.services, containers):
        c['Mounts'].clear()
        config['services'][service]['volumes'].clear()
    add_mount(usage_stack, LOG, external, writable=True)
    with pytest.raises(prod.GuardUpdateError):
        guard._validate_configuration([], containers, config)


def test_pinned_usage_preserves_readonly_sibling(usage_stack):
    guard, containers, config, external = usage_stack
    original = json.dumps([containers, config])
    guard._validate_configuration([], containers, config)
    assert json.dumps([containers, config]) == original
    assert str(external) not in guard.config_paths
    with pytest.raises(prod.GuardUpdateError, match='GUARD_SOURCE_OVERRIDDEN_BY_MOUNT'):
        prod.ProductionGuard(prod.run, guard.root, guard.commit)._validate_configuration([], containers, config)


def test_pinned_usage_rechecks_directory_before_switch(usage_stack):
    guard, containers, config, external = usage_stack
    guard._validate_configuration([], containers, config)
    external.rename(external.with_name('old'))
    external.mkdir()
    with pytest.raises(prod.GuardUpdateError, match='GUARD_USAGE_CHANGED'):
        guard.verify_candidate()


@pytest.mark.parametrize('case', ['runtime-rw', 'compose-rw', 'volume', 'compose-volume', 'missing-live',
                                  'missing-config', 'duplicate', 'duplicate-config', 'other-source', 'split',
                                  'missing-path', 'file', 'changed-dir', 'asymmetric', 'parent', 'guard',
                                  'other-sibling', 'nested', 'external'])
def test_pinned_usage_rejects_drift(usage_stack, case):
    guard, containers, config, external = usage_stack
    mounts = containers[1]['Mounts']
    volumes = config['services']['netbox-worker']['volumes']
    if case == 'runtime-rw':
        mounts[0]['RW'] = True
    elif case == 'compose-rw':
        volumes[0].pop('read_only')
    elif case == 'volume':
        mounts[0]['Type'] = 'volume'
    elif case == 'compose-volume':
        volumes[0]['type'] = 'volume'
    elif case == 'missing-live':
        mounts.clear()
    elif case == 'missing-config':
        volumes.clear()
    elif case == 'duplicate':
        mounts.extend(mounts)
    elif case == 'duplicate-config':
        volumes.extend(volumes)
    elif case in ('other-source', 'split'):
        volumes[0]['source'] = str(guard.root)
        if case == 'split':
            mounts[0]['Source'] = str(guard.root)
    elif case in ('missing-path', 'file', 'changed-dir'):
        if case == 'changed-dir':
            guard._validate_configuration([], containers, config)
        external.rename(external.with_name('old'))
        if case == 'file':
            external.touch()
        elif case == 'changed-dir':
            external.mkdir()
    elif case == 'asymmetric':
        volumes.clear()
        mounts.clear()
    else:
        dest = {'parent': '/opt/netbox-sync-guard', 'guard': '/opt/netbox-sync-guard/netbox_guard',
                'other-sibling': USAGE + '_other', 'nested': USAGE + '/child', 'external': '/data'}[case]
        mounts.append(dict(Destination=dest, Type='bind', Source=str(external), RW=False))
    with pytest.raises(prod.GuardUpdateError):
        guard._validate_configuration([], containers, config)


def test_pinned_release_only_accepts_reviewed_tree(monkeypatch):
    def git(*args):
        if 'get-url' in args:
            return 'https://github.com/CloseName/netbox-sync.git'
        if 'rev-parse' in args:
            return 'a'*40
        if 'diff' in args:
            assert prod.SYNC_RELEASE in args and 'migrations' in args and 'netbox_sync' in args
            return diff
        return ''
    monkeypatch.setattr(prod, 'run', git)
    diff = 'netbox_sync/selectel_collect.py'
    with pytest.raises(prod.GuardUpdateError, match='NOT_CODE_ONLY'):
        prod.check_release('a'*40, pinned=True)
    diff = ''
    prod.check_release('a'*40, pinned=True)


@pytest.mark.parametrize('case', ['ok', 'timer', 'schedule', 'pending', 'uncertain', 'source', 'empty'])
def test_pinned_idle_only(case):
    row = dict(status='completed', schedule={'kind': 'off'})
    if case == 'schedule':
        row['schedule']['kind'] = 'days'
    if case == 'pending':
        row['lifecycle_pending'] = True
    if case == 'uncertain':
        row['error'] = 'IMPORT_UNCONFIRMED'
    state = ('1'*16, {} if case == 'empty' else {'42':row}, 'active' if case == 'timer' else 'inactive',
             ['0', '1' if case == 'source' else '0', '0'])
    if case == 'ok':
        prod.check_idle(state)
    else:
        with pytest.raises(prod.GuardUpdateError):
            prod.check_idle(state)


@pytest.mark.parametrize('case', ['ok', 'other-tag', 'jobs', 'cancel', 'different-model', 'wrong-database',
                                  'db-drift', 'pin-exists', 'target-exists', 'changed-tag', 'failed-https'])
def test_pinned_update(tmp_path, monkeypatch, capsys, case):
    from deploy.update_production_guard import PinnedGuard
    monkeypatch.setattr(prod, 'exclusive', lambda p: nullcontext())
    monkeypatch.setattr(prod, 'check_release', lambda *a, **k: None)
    monkeypatch.setattr('builtins.input', lambda _: 'no' if case == 'cancel' else 'APPLY')
    revision = 'a'*40
    root = tmp_path.resolve()
    first = [root/name for name in ('docker-compose.yml','docker-compose.override.yml','docker-compose.images.yml',
                                    'docker-compose.guard.yml','docker-compose.usage.yml')]
    before = root / ('docker-compose.guard-'+prod.BASE+'.yml')
    after = root / ('docker-compose.guard-'+revision+'.yml')
    for f in first + [before]:
        f.write_text('original')
    if case == 'pin-exists':
        after.write_text('keep')
    old, new = 'sha256:'+'1'*64, 'sha256:'+'2'*64
    old_tag = 'netbox-with-sync-guard:'+prod.BASE
    new_tag = 'netbox-with-sync-guard:'+revision
    events = []
    def hashes(directory, project, doc):
        services = json.loads(doc)['services']
        return {key: ('b' if value.get('image')==new_tag else 'a')*64 for key,value in services.items()}
    monkeypatch.setattr(shared, 'resolved_hashes', hashes)
    monkeypatch.setattr(prod, 'resolved_hashes', hashes)
    def container(name):
        db = name == 'postgres'
        updated = 'up' in events and not db
        paths = first + [after if updated else before]
        labels = {'com.docker.compose.project.working_dir':root.as_posix(),
                  'com.docker.compose.project':'wrong' if db and case=='wrong-database' else 'netbox',
                  'com.docker.compose.service':name,
                  'com.docker.compose.config-hash':('c' if db and case=='db-drift' else 'b' if updated else 'a')*64,
                  'com.docker.compose.project.config_files':','.join(f.as_posix() for f in paths)}
        return dict(Id=name, Image=new if updated else old, State=dict(Running=True), Mounts=[],
                    Config=dict(Image=new_tag if updated else old_tag, Labels=labels))
    def run(*cmd):
        assert not set(cmd).intersection({'systemctl','pg_dump','configure_selectel_cleanup','down'})
        if 'migrate' in cmd:
            assert '--check' in cmd
        if cmd[:2] == ('docker','inspect'):
            return json.dumps([container(n) for n in cmd[2:]])
        if cmd[:3] == ('docker','image','ls'):
            return 'existing' if case=='target-exists' else ''
        if cmd[:3] == ('docker','image','inspect'):
            update = cmd[-1] in (new,new_tag)
            image = new if update else old
            if cmd[-1] == new_tag and case == 'changed-tag' and 'image-check' in events:
                image = old
            return json.dumps([dict(Id=image,Config=dict(Labels={
                'org.opencontainers.image.revision':revision if update else prod.BASE}))])
        if cmd[:2] == ('docker','compose'):
            paths = [cmd[i+1] for i,a in enumerate(cmd) if a=='-f']
            assert paths[:5] == [f.as_posix() for f in first]
            if '--hash' in cmd:
                return cmd[-1]+' '+'a'*64
            if 'ps' in cmd:
                return '\n'.join(cmd[cmd.index('-q')+1:])
            if 'config' in cmd:
                tag = old_tag if len(paths)==6 else 'live'
                if paths[-1]==after.as_posix():
                    tag = json.loads(after.read_text())['services']['netbox']['image']
                if case=='other-tag':
                    tag = 'live'
                db = {'drift':True} if case=='different-model' and len(paths)==5 else {}
                return json.dumps({'services':{'netbox':dict(image=tag),'netbox-worker':dict(image=tag),'postgres':db}})
            if 'stop' in cmd:
                assert paths[-1]==before.as_posix()
                events.append('stop')
            if 'up' in cmd:
                assert paths[-1]==after.as_posix() and len(paths)==6
                assert cmd[-2:]==('netbox','netbox-worker')
                assert {'--no-deps','--no-build','--wait','never'} <= set(cmd)
                events.append('up')
        if 'shell' in cmd and 'PROD:' in cmd[-1]:
            return 'PROD:'+json.dumps(['1'*16,case=='jobs'])
        if 'shell' in cmd:
            return 'GUARD_DB:'+json.dumps(dict(HOST='postgres',NAME='netbox',USER='netbox',NATIVE=True))
        if cmd[0]=='curl':
            return '503' if case=='failed-https' and 'up' in events else '200'
        if 'sync_guard_release_check' in cmd:
            return 'GUARD_CHECK:'+json.dumps(dict(fingerprint=prod.AFTER if 'up' in events else prod.BEFORE,
                                                  selectel_protocol=1,native_reconcile=True))
        if cmd[:3]==('docker','image','tag'):
            assert cmd[-1] != old_tag
        if cmd[:2]==('docker','build'):
            events.append('build')
        if cmd[:2]==('docker','run'):
            events.append('image-check')
            return 'GUARD_IMAGE:'+json.dumps(dict(fingerprint=prod.AFTER))
        return ''
    guard = PinnedGuard(run, Path(__file__).parents[1], revision)
    guard.root = root
    if case=='ok':
        guard.apply()
        assert 'GUARD_OK' in capsys.readouterr().out
        assert events==['build','image-check','stop','up']
        assert json.loads(after.read_text())['services']=={
            'netbox':{'image':new_tag}, 'netbox-worker':{'image':new_tag}}
    else:
        with pytest.raises(prod.GuardUpdateError):
            guard.apply()
        assert 'GUARD_OK' not in capsys.readouterr().out
        if case=='failed-https':
            assert events.count('up')==1
        else:
            assert 'stop' not in events and 'up' not in events
        if case=='pin-exists':
            assert after.read_text()=='keep'
    assert before.read_text()=='original'


@pytest.mark.parametrize('role', ['sync','netbox'])
def test_check_only_cannot_activate(monkeypatch, role, tmp_path, capsys):
    events = []
    monkeypatch.setattr(prod, 'ROOT', tmp_path)
    monkeypatch.setattr(prod.os, 'geteuid', lambda:0, raising=False)
    monkeypatch.setattr(prod.socket, 'gethostname', lambda: 'netbox-sync' if role=='sync' else 'netbox')
    monkeypatch.setattr(prod.sys.stdin, 'isatty', lambda:True)
    monkeypatch.setattr(prod.os, 'chdir', lambda path: None)
    for k in ('DOCKER_HOST','DOCKER_CONTEXT','COMPOSE_FILE','COMPOSE_PROFILES','COMPOSE_ENV_FILES'):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(prod.sys, 'argv', ['guard',role,'--pinned','--check-only','--commit','a'*40])
    monkeypatch.setattr(prod, 'check_release', lambda c, pinned:events.append(pinned))
    monkeypatch.setattr(prod, 'run', lambda *args:'default' if args==('docker','context','show') else pytest.fail())
    monkeypatch.setattr(prod, 'hold', lambda **kw:events.append(kw))
    monkeypatch.setattr(prod.PinnedGuard, 'inspect_live', lambda self,*args:events.append(args))
    monkeypatch.setattr(prod.PinnedGuard, 'check_destination', lambda self:events.append('read'))
    monkeypatch.setattr(prod.ProductionGuard, 'apply', lambda self:pytest.fail())
    prod.main()
    assert events == ([True,dict(pinned=True,check_only=True)] if role=='sync'
                      else [True,(prod.BASE,prod.BEFORE),'read'])


def test_pinned_tls_never_skips_verification(tmp_path):
    ca = tmp_path / 'approved.pem'
    ca.touch()
    calls = []
    guard = prod.PinnedGuard(lambda *args:calls.append(args) or '200', tmp_path, 'a'*40)
    guard.ca_file = ca
    guard.https()
    assert calls[0][-3:] == ('--cacert',str(ca),guard.login_url)
    assert '--insecure' not in calls[0] and '-k' not in calls[0]


@pytest.mark.skipif(prod.os.name != 'posix', reason='Linux process locks')
def test_hold_pinned_sync(tmp_path, monkeypatch, capsys):
    import fcntl
    store = tmp_path / 'secrets/netbox'
    (store/'selectel').mkdir(parents=True)
    release = tmp_path / 'releases' / prod.SYNC_RELEASE
    release.mkdir(parents=True)
    (tmp_path/'current').symlink_to(release)
    monkeypatch.setattr(prod,'ROOT',tmp_path)
    monkeypatch.setattr(prod,'RUNTIME',tmp_path)
    monkeypatch.setattr(prod,'run',lambda *cmd:'sha256:'+'1'*64)
    monkeypatch.setattr(prod,'workers',lambda image:[image])
    paths = [store/'bootstrap.lock',store/'selectel/collection.lock',tmp_path/'apply.lock',
             tmp_path/'apply.lock.reconciliation']
    def state(**kw):
        for path in paths:
            with path.open('r') as handle, pytest.raises(BlockingIOError):
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return '1'*16,{'42':dict(status='completed')},'inactive',['0']*3
    monkeypatch.setattr(prod,'sync_state',state)
    monkeypatch.setattr('builtins.input',lambda _:'RELEASE')
    prod.hold(pinned=True)
    assert 'SYNC_RELEASED' in capsys.readouterr().out
