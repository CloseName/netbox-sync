import copy
import json
import pytest
from netbox_sync.pfsense_preview import build_preview, load_snapshot, SnapshotError


def sample():
    snapshot = dict(schema='netbox-sync.pfsense.network.v1', collected_at='2026-10-03T18:58:29Z',
        version='2.7.2-RELEASE', configuration=dict(interfaces=[dict(id='wan', name='WAN',
        device='vtnet0', enabled=True, ipv4_config='192.0.2.9', ipv4_prefix='28',
        ipv6_config='dhcp6', ipv6_prefix='', configured_mtu='')], vlans=[]),
        runtime=dict(ifconfig='vtnet0: flags=1008843<UP,BROADCAST,RUNNING,LOWER_UP> metric 0 mtu 1500\n'
        '\tether bc:24:11:90:8c:32\n'
        '\tinet 192.0.2.9 netmask 0xfffffff0 broadcast 192.0.2.15\n'
        '\tinet 192.0.2.3 netmask 0xfffffff0 broadcast 192.0.2.15\n'
        '\tinet6 fe80::1%vtnet0 prefixlen 64 scopeid 0x1\n'
        '\tmedia: Ethernet autoselect (10Gbase-T <full-duplex>)\n'
        '\tstatus: active\n'
        'lo0: flags=1008049<UP,LOOPBACK,RUNNING> metric 0 mtu 16384\n'
        '\tinet 127.0.0.1 netmask 0x0\n'))
    inventory = [dict(id=17, vm_id=2609, name='vmbr0', mac='BC:24:11:90:8C:32')]
    return snapshot, inventory


def test_addresses_and_names_preserved_without_writes_or_inference():
    snapshot, inventory = sample()
    original = copy.deepcopy((snapshot, inventory))
    result = build_preview(snapshot, inventory, 2609)
    row = result['interfaces'][0]
    assert result['all_interfaces_matched']
    assert result['mode'] == 'READ_ONLY'
    assert row['match'] == dict(id=17, name='vmbr0')
    assert row['configuration']['name'] == 'WAN'
    assert row['runtime']['mtu'] == 1500
    assert [a['address'] for a in row['runtime']['addresses']] == ['192.0.2.9/28', '192.0.2.3/28', 'fe80::1/64']
    assert not row['runtime']['addresses'][2]['ipam_candidate']
    assert row['configuration']['ipv6_config'] == 'dhcp6'
    assert result['unmapped_runtime_devices'] == ['lo0']
    assert original == (snapshot, inventory)


@pytest.mark.parametrize('side', ['netbox', 'runtime'])
def test_duplicate_mac_never_selects_arbitrarily(side):
    snapshot, inventory = sample()
    if side == 'netbox':
        inventory.append(dict(inventory[0], id=18))
    else:
        snapshot['runtime']['ifconfig'] += 'vtnet1: flags=1<UP> metric 0 mtu 1500\n\tether bc:24:11:90:8c:32\n'
    result = build_preview(snapshot, inventory, 2609)
    assert result['issues'][0]['code'] == 'AMBIGUOUS_MAC'
    assert result['interfaces'][0]['match'] is None


def test_no_name_or_ip_fallback():
    snapshot, inventory = sample()
    inventory[0].update(name='WAN', mac='bc:24:11:90:8c:34')
    result = build_preview(snapshot, inventory, 2609)
    assert result['issues'][0]['code'] == 'NO_VM_INTERFACE_MATCH'
    assert result['unmatched_vm_interfaces'] == [17]


def test_foreign_vm_rejected_even_with_matching_mac():
    snapshot, inventory = sample()
    inventory[0]['vm_id'] = 2610
    with pytest.raises(SnapshotError):
        build_preview(snapshot, inventory, 2609)


@pytest.mark.parametrize('case', ['schema', 'date', 'duplicate_device', 'duplicate_id', 'mask', 'truncated', 'scope'])
def test_malformed_snapshot_fails_closed(case):
    snapshot, inventory = sample()
    if case == 'schema': snapshot['schema'] = 'other'
    if case == 'date': snapshot['collected_at'] = 'yesterday'
    if case == 'duplicate_device': snapshot['configuration']['interfaces'] *= 2
    if case == 'duplicate_id': inventory *= 2
    if case == 'mask': snapshot['runtime']['ifconfig'] = snapshot['runtime']['ifconfig'].replace('0xfffffff0', '0xff00ff00')
    if case == 'truncated': snapshot['runtime']['ifconfig'] = 'vtnet0: flags='
    if case == 'scope': snapshot['runtime']['ifconfig'] = snapshot['runtime']['ifconfig'].replace('%vtnet0', '%vtnet9')
    with pytest.raises(SnapshotError):
        build_preview(snapshot, inventory, 2609)


def test_missing_runtime_interface_is_explicit():
    snapshot, inventory = sample()
    snapshot['configuration']['interfaces'][0]['device'] = 'missing0'
    result = build_preview(snapshot, inventory, 2609)
    assert result['issues'][0]['code'] == 'RUNTIME_MISSING'


def test_json_duplicate_keys_rejected(tmp_path):
    path = tmp_path / 'snapshot.json'
    path.write_text('{"schema":"one","schema":"two"}')
    with pytest.raises(SnapshotError): load_snapshot(path)


def test_extra_secret_fields_are_not_forwarded():
    snapshot, inventory = sample()
    snapshot['password'] = 'DO_NOT_EXPORT'
    snapshot['configuration']['interfaces'][0]['password'] = 'DO_NOT_EXPORT'
    assert 'DO_NOT_EXPORT' not in json.dumps(build_preview(snapshot, inventory, 2609))


def test_assigned_openvpn_tun_is_not_a_vm_adapter():
    snapshot, inventory = sample()
    interfaces = snapshot["configuration"]["interfaces"]
    interfaces.append(dict(interfaces[0], id="opt4", device="ovpns7", name="VPN"))
    snapshot["runtime"]["ifconfig"] += (
        "ovpns7: flags=1008043<UP,RUNNING> metric 0 mtu 1500\n"
        "\tgroups: tun openvpn\n"
    )
    result = build_preview(snapshot, inventory, 2609)
    assert result["all_interfaces_matched"]
    assert result["unmatched_vm_interfaces"] == []
    assert result["unmapped_runtime_devices"] == ["lo0", "ovpns7"]
    assert [row["match"]["id"] for row in result["interfaces"]] == [17]

    original_mac = inventory[0]["mac"]
    inventory[0]["mac"] = "02:00:00:00:00:01"
    assert build_preview(snapshot, inventory, 2609)["unmatched_vm_interfaces"] == [17]
    inventory[0]["mac"] = original_mac
    snapshot["runtime"]["ifconfig"] = snapshot["runtime"]["ifconfig"].replace("tun openvpn", "tun")
    assert not build_preview(snapshot, inventory, 2609)["all_interfaces_matched"]
    interfaces.pop(0)
    snapshot["runtime"]["ifconfig"] += "\tgroups: tun openvpn\n"
    with pytest.raises(SnapshotError):
        build_preview(snapshot, [], 2609)

def test_only_configured_openvpn_is_projected_alongside_four_adapters():
    from datetime import datetime
    from pathlib import Path
    from runpy import run_path
    module = run_path(str(Path(__file__).parents[1] / "deploy/netbox_guard/pfsense_network.py"))
    snapshot_record = module["snapshot_record"]
    tunnel_assignments = module["tunnel_assignments"]

    snapshot, inventory = sample()
    configured = snapshot["configuration"]["interfaces"]
    for i in range(1, 4):
        mac = f"02:00:00:00:00:0{i}"
        configured.append(dict(configured[0], id=f"opt{i}", device=f"em{i}"))
        inventory.append(dict(inventory[0], id=17+i, mac=mac))
        snapshot["runtime"]["ifconfig"] += f"em{i}: flags=1<UP> metric 0 mtu 1500\n\tether {mac}\n"
    configured.append(dict(configured[0], id="opt4", device="ovpns7", name="OVPNCLOUD"))
    for i in range(1, 8):
        snapshot["runtime"]["ifconfig"] += (
            f"ovpns{i}: flags=1<UP> metric 0 mtu 1500\n\tgroups: tun openvpn\n"
            f"\tinet 10.1.{i}.1 netmask 0xffffff00\n"
        )
    preview = build_preview(snapshot, inventory, 2609)
    network = snapshot_record(preview, now=datetime.fromisoformat(snapshot["collected_at"]))
    assert len(network["interfaces"]) == 4
    rows = list(tunnel_assignments(network, 4))
    assert len(rows) == 1
    assert rows[0]["order"] == 5
    assert rows[0]["descr"] == ["OVPNCLOUD"]
    assert rows[0]["device"] == ["ovpns7"]
    assert rows[0]["name"] == ["opt4"]
    assert rows[0]["status"] == ["UP"]
    assert rows[0]["address"] == ["10.1.7.1/24"]
    assert "native_interface_id" not in rows[0]
    assert list(tunnel_assignments({}, 4)) == []
