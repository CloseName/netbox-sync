"""Anonymized cloud-gate regression, using the real Neutron collection and Guard projection."""
import json
from unittest.mock import patch

import pytest

from netbox_sync import selectel_collect, selectel_runner
from netbox_sync.selectel_control import public
from tests.test_selectel_inventory import mod
from tests.test_selectel_runner_order_contract import runner
from tools.selectel_audit.client import AuditError
from tools.selectel_audit.collector import Collector, Credentials
from tools.selectel_audit.test_audit import FakeClient

PROJECT = 'a' * 32
REGION = 'ru-9'
BASE = 'https://ru-9.cloud.api.selcloud.ru/public-network'
PORT, NETWORK, SUBNET, VM = [f'{n:08d}-abcd-4abc-8abc-000000000001' for n in range(1, 5)]
IP = '198.51.100.12'
PARAMS = dict(subnet='198.51.100.0/24', gateway='198.51.100.1')
RECORD = dict(id=PORT, project_id=PROJECT, network_id=NETWORK, ip_address=IP, **PARAMS)
PUBLIC = {'port': {**RECORD, 'description': 'never-store', 'extra': 'never-store'}}
NEUTRON = dict(id=PORT, project_id=PROJECT, device_id=VM, network_id=NETWORK, device_owner='compute:ru-9a',
               status='ACTIVE', revision_number=5, fixed_ips=[dict(ip_address=IP, subnet_id=SUBNET)])
ENDPOINT = dict(region_id=REGION, interface='public', url=BASE)


def collect(response=PUBLIC, *, endpoints=None, ports=None, networks=None, subnets=None):
    control = dict(NEUTRON, id='00000006-abcd-4abc-8abc-000000000001', network_id='private',
                   fixed_ips=[dict(ip_address='10.1.1.2', subnet_id='private-sub')])
    client = FakeClient([
        networks if isinstance(networks, Exception) else {'networks': [{'id': 'private'}, *(networks or [])]},
        {'subnets': [{'id': 'private-sub', 'network_id': 'private'}, *(subnets or [])]},
        {'ports': [control, *(ports if ports is not None else [NEUTRON])]},
        {'floatingips': []}, {'routers': []}, {'security_groups': []},
        {'servers': [{'id': VM, 'name': 'cloud-gate'}]}, {'flavors': []}, response,
    ])
    reader = Collector(Credentials('29916'), client=client)
    reader.collect_catalog('project-token', [
        dict(type='public-network', endpoints=[ENDPOINT] if endpoints is None else endpoints),
        dict(type='network', endpoints=[dict(ENDPOINT, url='https://ru-9.cloud.api.selcloud.ru/network')]),
        dict(type='compute', endpoints=[dict(ENDPOINT, url='https://ru-9.cloud.api.selcloud.ru/compute')]),
    ], PROJECT)
    reader.document.update(account_verified=True, finished_at='2026-12-16T19:00:00Z', projects=[dict(id=PROJECT)])
    with patch.object(selectel_collect, 'Collector') as factory:
        factory.return_value.run.return_value = reader.document
        result = selectel_collect.run(dict(operation='collect', account='29916', username='test', password='fixture'))
    return result, client.calls[8:]


def test_cloud_gate():
    result, calls = collect()
    assert calls == [(BASE + '/v1/public_ports/' + PORT, 'project-token', {})]
    assert result['public_port_evidence']['observations'] == [
        dict(source='public-network', project=PROJECT, region=REGION, port_id=PORT, device_id=VM,
             network_id=NETWORK, subnet_id=SUBNET, ip_address=IP, status='collected', **PARAMS)]
    assert 'never-store' not in json.dumps(result)
    assert PARAMS['subnet'] not in json.dumps([result['document'], result['registry'], result['summary']])
    snapshot, = mod.Inventory(result['document']).normalize().values()
    assert mod.unresolved_addresses(snapshot) == [
        dict(port_id=PORT, network_id=NETWORK, subnet_id=SUBNET, ip_address=IP, reason='network_scope_missing')]


@pytest.mark.parametrize('response, reason', [
    (AuditError('HTTP_403'), 'HTTP_403'), (AuditError('HTTP_404'), 'HTTP_404'),
    (TimeoutError('never-store'), 'CONNECTION_FAILED'),
    ({}, 'UNEXPECTED_RESPONSE_SHAPE'), ({'port': []}, 'UNEXPECTED_RESPONSE_SHAPE'),
    *[({'port': dict(RECORD, **{key: 'mismatch'})}, 'PUBLIC_PORT_MISMATCH')
      for key in ('id', 'project_id', 'network_id', 'ip_address')],
    *[({'port': dict(RECORD, **change)}, 'PUBLIC_PARAMETERS_INVALID') for change in (
        {'gateway': None}, {'gateway': IP}, {'gateway': '198.51.100.255'},
        {'gateway': '203.0.113.1'}, {'gateway': 1}, {'subnet': '198.51.100.12/24'},
        {'subnet': '203.0.113.0/24'}, {'subnet': '::/0'}, {'subnet': None})],
])
def test_unresolved_keeps_neutron_but_no_unconfirmed_parameters(response, reason):
    result, calls = collect(response)
    assert len(calls) == 1
    row, = result['public_port_evidence']['observations']
    assert row['status'] == reason and row['ip_address'] == IP
    assert not {'subnet', 'gateway'}.intersection(row)
    snapshot, = mod.Inventory(result['document']).normalize().values()
    assert mod.unresolved_addresses(snapshot)[0]['reason'] == 'network_scope_missing'
    assert 'never-store' not in json.dumps(result)


@pytest.mark.parametrize('endpoints', [
    [], [dict(ENDPOINT, interface='internal')], [dict(ENDPOINT, region_id='ru-1')],
    [dict(ENDPOINT, url=BASE.replace('ru-9', 'ru-1'))], [dict(ENDPOINT, url=BASE + '?q=1')],
    [dict(ENDPOINT, url='https://outside.invalid/public-network')],
    [ENDPOINT, dict(ENDPOINT, url='https://different.selectel.ru/public-network')],
])
def test_catalog_is_project_regional_and_unambiguous(endpoints):
    result, calls = collect(endpoints=endpoints)
    assert not calls
    assert result['public_port_evidence']['observations'][0]['status'] == 'PUBLIC_ENDPOINT_UNRESOLVED'


@pytest.mark.parametrize('changes', [
    {'project_id': 'b' * 32}, {'tenant_id': 'b' * 32}, {'project_id': None},
    {'id': '../unsafe'}, {'device_id': SUBNET}, {'network_id': None},
    {'fixed_ips': []}, {'fixed_ips': NEUTRON['fixed_ips'] * 2},
    {'fixed_ips': [dict(ip_address='10.1.1.2', subnet_id=SUBNET)]},
    {'fixed_ips': [dict(ip_address='not-an-ip', subnet_id=SUBNET)]},
])
def test_never_probe_ambiguous_or_unrelated_ports(changes):
    result, calls = collect(ports=[dict(NEUTRON, **changes)])
    assert not calls and 'public_port_evidence' not in result


def test_visible_scope_skips_api_but_missing_subnet_uses_it():
    networks = [dict(id=NETWORK)]
    result, calls = collect(networks=networks, subnets=[dict(id=SUBNET, network_id=NETWORK)])
    assert not calls and 'public_port_evidence' not in result
    result, calls = collect(networks=networks, endpoints=[dict(ENDPOINT, url=BASE + '/v1/'), ENDPOINT],
                            ports=[NEUTRON, NEUTRON])
    assert len(calls) == 1 and calls[0][0] == BASE + '/v1/public_ports/' + PORT
    assert len(result['public_port_evidence']['observations']) == 1
    snapshot, = mod.Inventory(result['document']).normalize().values()
    assert mod.unresolved_addresses(snapshot)[0]['reason'] == 'subnet_scope_missing'


def test_conflicting_duplicates_are_not_selected():
    result, calls = collect(ports=[NEUTRON, dict(NEUTRON, network_id=SUBNET), NEUTRON])
    assert not calls and 'public_port_evidence' not in result


def test_budget_does_not_truncate_neutron(monkeypatch):
    monkeypatch.setattr('tools.selectel_audit.public_ports.MAX_OBSERVATIONS', 1)
    result, calls = collect(ports=[NEUTRON, dict(NEUTRON, id=SUBNET)])
    assert len(calls) == 1
    assert result['public_port_evidence']['omitted'] == 1
    snapshot, = mod.Inventory(result['document']).normalize().values()
    assert len(mod.unresolved_addresses(snapshot)) == 2


@pytest.mark.parametrize('failure', [False, True])
def test_runner_keeps_only_confirmed_observations_private(runner, monkeypatch, failure):
    state, _, _, _ = runner
    result, _ = collect()
    original = selectel_runner.child

    def child(value, timeout):
        if value['operation'] == 'collect':
            return result
        if value['operation'] == 'import':
            assert PARAMS['subnet'] not in json.dumps(value['payload'])
            if failure:
                return {'error': 'IMPORT_UNCONFIRMED'}
        return original(value, timeout)

    monkeypatch.setattr(selectel_runner, 'child', child)
    selectel_runner.main()
    assert 'public_port_evidence' not in public(state)
    assert PARAMS['subnet'] not in json.dumps(public(state))
    if failure:
        assert 'public_port_evidence' not in state and state['next_run'] is None
        return
    assert state['public_port_evidence'] == dict(result['public_port_evidence'], run_id=state['run_id'])
    selectel_runner.main()
    assert len(state['public_port_evidence']['observations']) == 1
    result.pop('public_port_evidence')
    selectel_runner.main()
    assert 'public_port_evidence' not in state


def test_state_budget_keeps_private_file_readable():
    state = {'run_id': 'run', 'summary': {'payload': 'x' * 119000}}
    selectel_runner._store_public_ports(state, {'observations': ['x' * 16000]})
    assert state['public_port_evidence']['status'] == 'STATE_BUDGET_EXCEEDED'
    assert len(json.dumps(state)) < 131072


def test_optional_evidence_never_displaces_the_import(monkeypatch, capsys):
    import io

    result, _ = collect()
    size = len(json.dumps({k: v for k, v in result.items() if k != 'public_port_evidence'}))
    monkeypatch.setattr('netbox_sync.selectel_payload.MAX_BYTES', size + 8)
    monkeypatch.setattr(selectel_collect, 'run', lambda _: result)
    monkeypatch.setattr(selectel_collect.sys, 'stdin', io.StringIO('{"operation":"collect"}'))
    selectel_collect.main()
    output = json.loads(capsys.readouterr().out)
    assert 'public_port_evidence' not in output
    assert output['document'] == result['document'] and output['registry'] == result['registry']


def test_conflicting_subnet_is_not_promoted():
    result, calls = collect(networks=[dict(id=NETWORK)], subnets=[dict(id=SUBNET, network_id=VM)])
    assert calls == [] and 'public_port_evidence' not in result


def test_no_fallback_from_partial_neutron_pages():
    result, calls = collect(networks=AuditError('HTTP_403'))
    assert not calls and 'public_port_evidence' not in result


def test_catalog_isolated_per_project_and_region():
    from tools.selectel_audit.public_ports import collect_public_ports

    client = FakeClient([])
    collector = Collector(Credentials('29916'), client=client)
    result, _ = collect()
    datasets = result['document']['datasets']
    servers = next(d for d in datasets if d['kind'] == 'servers')
    for overrides in ({'region': 'ru-1'}, {'project': 'b' * 32}, {'status': 'HTTP_403'}):
        changed = [dict(d, **overrides) if d is servers else d for d in datasets]
        collect_public_ports(collector, 'fixture', [dict(type='public-network', endpoints=[ENDPOINT])],
                             PROJECT, changed)
    assert not client.calls and 'public_port_evidence' not in collector.document
