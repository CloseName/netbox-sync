"""Readable native cards retain provider facts without pretending IP ownership."""
import importlib
from pathlib import Path
import sys
from types import ModuleType


package = ModuleType('selectel_display_fixture')
package.__path__ = [str(Path(__file__).parents[1] / 'deploy/netbox_guard')]
sys.modules[package.__name__] = package


def test_native_card_components_and_addresses():
    panel = importlib.import_module(package.__name__ + '.provider_card_display').panel
    snapshot = dict(identity=dict(account='123', project='p', region='', kind='dedicated'), sections={
        'hardware': {'data': {'cpu': [{'name': 'Xeon', 'count': 2}],
                              'ram': [{'name': '32 GB ECC', 'count': 4}],
                              'disk': [{'name': 'SSD 960 GB', 'count': 2}]}},
        'public_ips': {'data': [{'ip': '94.26.228.220'}]},
        'private_ips': {'data': [{'ip': '10.25.0.1'}]},
        'placement': {'data': {'name': 'SPB-4'}},
    })
    value = panel(snapshot, 'Production')
    assert dict(value['fields'])['Процессоры'] == '2 × Xeon'
    assert dict(value['fields'])['Память'] == '4 × 32 GB ECC'
    assert value['addresses'] == ['94.26.228.220', '10.25.0.1']
    assert value['project'] == 'Production' and value['location'] == 'SPB-4'
    assert 'primary' not in value
    snapshot['identity']['kind'] = 'cloud_vm'
    snapshot['sections']['hardware']['data'] = {'vcpus': 8, 'ram': 16384}
    assert not panel(snapshot)['fields']  # VM resources already have native fields.
    assert panel(None) is None


def test_routing_search_subnet_membership_and_orphans():
    browser = importlib.import_module(package.__name__ + '.routing_browser')
    rows = [dict(key='r', kind='global_router', sections={'routers': {'data': {'name': 'Router'}}}),
            dict(key='n', kind='routing_network', sections={'networks': {'data': {'name': 'LAN', 'vlan': 1368}}}),
            dict(key='s', kind='routing_subnet', sections={'subnets': {'data': {'cidr': '10.78.12.0/26', 'gateway': '10.78.12.1'}}}),
            dict(key='orphan', kind='routing_network', sections={'networks': {'data': {'name': 'Unknown parent'}}})]
    edges = [dict(source='r', target='n', relation='contains'), dict(source='n', target='s', relation='contains')]
    result = browser.context(rows, edges, rows[0], '10.78.12.42', {})
    assert [n['name'] for n in result['networks']] == ['LAN']
    assert result['networks'][0]['subnets'][0]['broadcast'] == '10.78.12.63'
    assert browser.context(rows, edges, rows[0], '10.79.1.1', {})['networks'] == []
    assert browser.context(rows, edges, None, '', {})['unlinked'][0]['name'] == 'Unknown parent'
    assert result['routing_problems']


def test_unified_hardware_host_priority_and_physical_disks():
    hardware = importlib.import_module(package.__name__ + '.hardware_display').panel
    snapshot = dict(identity=dict(kind='dedicated'), sections={'hardware': {'data': {
        'cpu': [{'name': 'Provider CPU', 'count': 1}],
        'ram': [{'name': '32 GB ECC', 'count': 8}],
        'disk': [{'name': '6 TB HDD SATA Enterprise', 'count': 2},
                 {'name': '480 GB SSD SATA', 'count': 2},
                 {'name': '6 TB HDD SATA Enterprise', 'count': 2}]}}})
    fields = dict(cpu_model='Host CPU', cpu_cores=6, cpu_threads=12, memory_mb=262030,
                  selectel_inventory=snapshot)
    result = hardware(fields)
    assert dict(result['fields'])['Процессор'] == 'Host CPU'
    assert dict(result['fields'])['Память по данным хоста'] == '255,89 ГиБ'
    assert result['cpu'][0] == ('Процессор', 'Host CPU')
    assert result['memory'][0] == ('Память по данным хоста', '255,89 ГиБ')
    assert result['disks'] == [dict(count=4, capacity='6 TB', kind='HDD'),
                               dict(count=2, capacity='480 GB', kind='SSD')]
    assert result['disk_count'] == 6
    assert hardware({'cpu_model': 'Standalone'})['fields'] == [('Процессор', 'Standalone')]
    assert hardware({}) is None
    assert hardware({'physical_disks': [{'name': 'datastore', 'size_bytes': 123}]}) is None


def test_explicit_configuration_is_split_without_inventing_dimm_count():
    hardware = importlib.import_module(package.__name__ + '.hardware_display').panel
    result = hardware({'selectel_inventory': {'sections': {'hardware': {'data': {
        'config_name': 'AMD Ryzen 7 3700X: 8 x 3.6GHz, 32 GB DDR4 non-ECC, 2 x 500 GB SSD NVMe M.2'}}}}})
    assert dict(result['fields'])['Установленная память'] == '32 GB DDR4 non-ECC'
    assert result['disks'] == [dict(count=2, capacity='500 GB', kind='SSD')]
    assert 'Конфигурация Selectel' not in dict(result['fields'])


def test_memory_units_and_route_tab_selection():
    hardware = importlib.import_module(package.__name__ + '.hardware_display').panel
    assert hardware({'memory_mb': 262005})['memory'][0][1] == '255,86 ГиБ'
    assert hardware({'memory_mb': 32768})['memory'][0][1] == '32 ГиБ'
    assert hardware({'memory_mb': 'unknown'})['memory'][0][1] == 'unknown'
    tabs = importlib.import_module(package.__name__ + '.routing_tabs').configure
    value = {'networks': [], 'routes': [{'name': 'PAM'}], 'routing_query': '10.160'}
    tabs(value, {'q': '10.160', 'resource': 'abc'})
    assert value['routing_tab'] == 'routes'
    assert 'resource=abc' in value['network_tab_url'] and 'q=10.160' in value['network_tab_url']
    tabs(value, {'q': '10.160', 'routing_tab': 'networks'})
    assert value['routing_tab'] == 'networks'


def test_server_networks_preserve_distinct_ports_and_provider_scopes():
    display = importlib.import_module(package.__name__ + '.provider_card_display')
    snapshot = dict(identity=dict(kind='dedicated'), sections={
        'networks': {'data': [{'uuid': 'n', 'vlan': 100}]},
        'ports': {'data': [{'uuid': 'a', 'networks': [{'uuid': 'n'}, {'uuid': 'n'}]},
                           {'uuid': 'b', 'networks': [{'uuid': 'n'}]}]},
        'public_ips': {'data': [{'ip': '192.0.2.1', 'network_uuid': 'p'}]},
        'private_ips': {'data': [{'ip': '10.0.0.1', 'subnet_uuid': 's'}]},
        'private_subnets': {'data': [{'uuid': 's', 'gateway': '10.0.0.254', 'network_uuid': 'n'}]},
    })
    assert [(r['port'], r['vlan']) for r in display.server_networks(snapshot)] == [('a', 100), ('b', 100)]
    details = display.address_details(snapshot)
    assert details['10.0.0.1'][0]['gateway'] == '10.0.0.254'
    assert details['10.0.0.1'][0]['network'] == 'n'
    assert details['192.0.2.1'][0]['scope'] != details['10.0.0.1'][0]['scope']


def test_same_vid_preserves_two_scoped_network_links():
    display = importlib.import_module(package.__name__ + '.provider_card_display')
    snapshot = dict(identity=dict(kind='dedicated'), sections={
        'ports': {'data': [{'uuid': 'a', 'port_name': 'ge-1/0/5', 'networks': [
            {'uuid': 'public', 'network_type': 'inet', 'vlan': 1608},
            {'uuid': 'private', 'network_type': 'local', 'vlan': 1608}]}]}})
    mappings = {'public': {'vid': 1608, 'url': '/one/'}, 'private': {'vid': 1608, 'url': '/two/'}}
    rows = display.link_ports(snapshot, mappings)
    assert [(r['kind'], r['vlan_url']) for r in rows] == [('inet', '/one/'), ('local', '/two/')]
    del mappings['private']
    assert 'vlan_url' not in display.link_ports(snapshot, mappings)[1]


def test_public_prefix_uses_allocation_not_gateway_or_host_mask():
    display = importlib.import_module(package.__name__ + '.provider_card_display')
    entry = dict(ip='8.8.8.8', resource_uuid='server', network_uuid='wan', subnet_uuid='s', gateway='8.8.8.1')
    subnet = dict(uuid='s', network_uuid='wan', subnet='8.8.8.8/32')
    def allocations():
        return list(display.public_allocations({'native_id': 'server'}, [entry], [subnet], {'8.8.8.8'}))
    assert allocations() == [('s', 'wan', '8.8.8.8/32')]
    subnet['network_uuid'] = 'other'
    assert allocations() == []
    subnet.update(network_uuid='wan', subnet='8.8.8.0/28')
    assert allocations() == [('s', 'wan', '8.8.8.0/28')]
    entry['resource_uuid'] = 'foreign'
    assert allocations() == []
