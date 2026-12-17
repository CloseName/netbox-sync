"""Opt-in disposable Docker regression; never uses a NetBox installation."""
import json
import os
import subprocess
import uuid

import pytest

from deploy.guard_config_hash import resolved_hashes

pytestmark = pytest.mark.skipif(os.environ.get('GUARD_COMPOSE_TEST') != '1', reason='Disposable Docker opt-in')


def test_resolved_hash_matches_created_container_and_detects_drift(tmp_path):
    project = 'guard-hash-' + uuid.uuid4().hex[:12]
    env = tmp_path / 'service.env'
    env.write_text("PRIVATE='literal$a$$b'\nEMPTY=\n", encoding='utf-8')
    model = {'services': {'probe': {
        'image': 'alpine:3.21', 'command': ['sleep', '60'],
        'env_file': [str(env)], 'environment': {'INLINE': 'inline$$literal'},
        'restart': 'unless-stopped',
    }}}
    path = tmp_path / 'compose.json'
    path.write_text(json.dumps(model), encoding='utf-8')
    command = ['docker', 'compose', '--project-directory', str(tmp_path), '-p', project, '-f', str(path)]
    def run(*args):
        return subprocess.run(args, text=True, stdin=subprocess.DEVNULL, capture_output=True,
                              check=True, timeout=120).stdout.strip()
    def hashes():
        return resolved_hashes(tmp_path, project, run(*command, 'config', '--format', 'json'))
    try:
        run(*command, 'create', 'probe')
        cid = run(*command, 'ps', '--all', '-q', 'probe')
        container = json.loads(run('docker', 'inspect', cid))[0]
        expected = container['Config']['Labels']['com.docker.compose.config-hash']
        assert hashes()['probe'] == expected
        assert 'PRIVATE=literal$a$$b' in container['Config']['Env']
        env.write_text("PRIVATE='changed'\nEMPTY=\n", encoding='utf-8')
        assert hashes()['probe'] != expected
        env.write_text("PRIVATE='literal$a$$b'\nEMPTY=\n", encoding='utf-8')
        model['services']['probe']['command'] = ['sleep', '61']
        path.write_text(json.dumps(model), encoding='utf-8')
        assert hashes()['probe'] != expected
    finally:
        run(*command, 'down')


def test_guard_switch_keeps_database_and_old_pin(tmp_path, monkeypatch):
    """Use disposable services and a random project. No operator credentials or existing stack."""
    from deploy import update_production_guard as prod

    project = 'guard-pin-' + uuid.uuid4().hex[:12]
    root = tmp_path.resolve() / 'stack'
    root.mkdir()
    usage = tmp_path.resolve() / 'usage'
    usage.mkdir()
    commit = uuid.uuid4().hex + '1'*8
    monkeypatch.setattr(prod, 'BASE', uuid.uuid4().hex + '0'*8)
    guard = prod.PinnedGuard(prod.run, root, commit)
    guard.root = root
    guard.image = 'netbox-with-sync-guard:' + commit
    guard.tag = 'netbox-with-sync-guard:' + prod.BASE
    images = [guard.tag, guard.image]
    services = {k: {'image': 'alpine:3.21', 'command': ['sleep','300'], 'network_mode':'none'}
                for k in ('netbox','netbox-worker','postgres')}
    paths = [root / name for name in ('docker-compose.yml','docker-compose.override.yml',
             'docker-compose.images.yml','docker-compose.guard.yml','docker-compose.usage.yml')]
    paths[0].write_text(json.dumps({'services': services}))
    logs = root.parent / 'logs'
    logs.mkdir()
    certificate = root.parent / 'test.crt'
    certificate.write_text('fixture')
    code = dict(type='bind', source=str(usage), target='/opt/netbox-sync-guard/netbox_usage', read_only=True)
    data = dict(type='bind', source=str(logs), target='/var/log/netbox-usage')
    ca = dict(type='bind', source=str(certificate), target='/etc/netbox/ca/example-DC-CA.crt', read_only=True)
    paths[1].write_text(json.dumps({'services': {s: {'volumes': [ca]} for s in guard.services}}))
    for path in paths[2:-1]:
        path.write_text('{"services":{}}')
    paths[-1].write_text(json.dumps({'services': {s: {'volumes': [code, data]} for s in guard.services}}))
    old = guard.pin(prod.BASE)
    old.write_text(json.dumps({'services': {s: {'image':guard.tag} for s in guard.services}}))
    command = ('docker','compose','--project-directory',str(root),'-p',project,
               *(v for path in paths+[old] for v in ('-f',str(path))))
    guard.command = command
    guard.run('docker','pull','alpine:3.21')
    for image in images:
        assert not guard.run('docker','image','ls','-q',image)
    try:
        for image in images:
            guard.run('docker','image','tag','alpine:3.21',image)
        guard.new_image = json.loads(guard.run('docker','image','inspect',guard.image))[0]['Id']
        guard.compose('up','-d','--pull','never','--wait','postgres',*guard.services)
        db = guard.compose('ps','-q','postgres')
        def snapshot():
            containers = {}
            for service in guard.services:
                ident = guard.compose('ps','-q',service)
                containers[service] = json.loads(guard.run('docker','inspect',ident))[0]
            guard.config_containers = containers
            guard.config_hashes = {k:c['Config']['Labels']['com.docker.compose.config-hash']
                                   for k,c in containers.items()}
            guard.check_config_hashes()
            config = json.loads(guard.compose('config', '--no-env-resolution', '--format', 'json'))
            guard._validate_configuration([str(p) for p in paths], list(containers.values()), config)
            for c in containers.values():
                actual = {m['Destination']: (m['Source'], m['RW']) for m in c['Mounts']}
                assert actual == {v['target']: (v['source'], v is data) for v in (code, data, ca)}
                assert guard.run('docker', 'exec', c['Id'], 'cat', ca['target']) == 'fixture'
                guard.run('docker', 'exec', c['Id'], 'touch', data['target'] + '/probe')
                assert (logs / 'probe').is_file()
            return containers
        previous = snapshot()
        guard.check_tag(prod.BASE)
        guard.pause()
        guard.activate()
        current = snapshot()
        assert guard.compose('ps','-q','postgres') == db
        assert old.exists()
        assert json.loads(guard.run('docker','image','inspect',guard.tag))[0]['Id']==guard.new_image
        for service, c in current.items():
            assert c['Config']['Image'] == guard.image
            assert c['Id'] != previous[service]['Id']
            assert c['Config']['Labels']['com.docker.compose.project.config_files'].split(',')[-1] == str(guard.pin(commit))
    finally:
        guard.compose('down')
        subprocess.run(['docker','image','rm',*images],capture_output=True,timeout=60)
