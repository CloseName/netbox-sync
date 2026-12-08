"""Provider facts on native cards, distinct from native interface assignments."""
from ipaddress import ip_address, ip_network
from .resource_presentation import components, obj, items


def address_order(value):
    try:
        address = ip_address(value)
        return (address.version, not address.is_global, int(address))
    except ValueError:
        return (9, True, value)


def panel(snapshot, project_name=''):
    if not isinstance(snapshot, dict) or not isinstance(snapshot.get('identity'), dict):
        return None
    identity = snapshot['identity']
    hardware, placement = obj(snapshot, 'hardware'), obj(snapshot, 'placement')
    addresses = {str(value['ip']) for name in ('public_ips', 'private_ips')
                 for value in items(snapshot, name) if value.get('ip')}
    addresses.update(str(value['addr']) for values in obj(snapshot, 'addresses').values()
                     if isinstance(values, list) for value in values
                     if isinstance(value, dict) and value.get('addr'))
    addresses.update(str(value['floating_ip_address']) for value in items(snapshot, 'floatingips')
                     if value.get('floating_ip_address'))
    fields = []
    if identity.get('kind') == 'dedicated':
        for name, label in (('cpu', 'Процессоры'), ('ram', 'Память'), ('disk', 'Диски')):
            value = components(hardware.get(name))
            if value:
                fields.append((label, value))
        if not fields:
            config = hardware.get('config_name') or obj(snapshot, 'details').get('config_name')
            if config:
                fields.append(('Конфигурация', config))
    operating = obj(snapshot, 'operating_system')
    os_name = operating.get('name') or operating.get('os_template')
    if os_name:
        fields.append(('Образ ОС провайдера', os_name))
    return dict(account=identity.get('account'), project=project_name,
                location=placement.get('name') or placement.get('OS-EXT-AZ:availability_zone')
                         or identity.get('region') or '',
                fields=fields, addresses=sorted(addresses, key=address_order),
                retained=any(s.get('retained') for s in snapshot.get('sections', {}).values()),
                placement_pending=bool(snapshot.get('placement_pending')))


def server_networks(snapshot):
    """One row per reported port/network link; never join VLAN numbers across scopes."""
    if not isinstance(snapshot, dict):
        return []
    if (snapshot.get('identity') or {}).get('kind') != 'dedicated':
        return []
    networks = {n['uuid']: n for n in items(snapshot, 'networks') if n.get('uuid')}
    rows = []
    seen = set()
    for port in items(snapshot, 'ports'):
        for link in port.get('networks') or []:
            key = link.get('uuid')
            network = {**networks.get(key, {}), **link}
            if key and port.get('uuid'):
                pair = (port['uuid'], key)
                if pair in seen:
                    continue
                seen.add(pair)
            rows.append(dict(port=port.get('port_name') or port.get('uuid'), network=key,
                             vlan=network.get('vlan'), kind=network.get('network_type')))
    return rows


def address_details(snapshot):
    """Keep provider scope, subnet and gateway alongside each native IP link."""
    result = {}
    for scope, label in (('public', 'Публичный'), ('private', 'Приватный')):
        subnets = {s['uuid']: s for s in items(snapshot, scope + '_subnets') if s.get('uuid')}
        for entry in items(snapshot, scope + '_ips'):
            if not entry.get('ip'):
                continue
            subnet = subnets.get(entry.get('subnet_uuid'), {})
            row = dict(scope=label, network=entry.get('network_uuid') or subnet.get('network_uuid'),
                       subnet=entry.get('subnet') or subnet.get('subnet') or subnet.get('network'),
                       gateway=entry.get('gateway') or subnet.get('gateway'))
            facts = result.setdefault(str(entry['ip']), [])
            if row not in facts:
                facts.append(row)
    return result


def link_ports(snapshot, vlans):
    """The provider network UUID is scoped to the current account, never the VID."""
    rows = server_networks(snapshot)
    for row in rows:
        vlan = vlans.get(row['network'])
        if vlan and vlan['vid'] == row['vlan']:
            row['vlan_url'] = vlan['url']
    return rows


def public_allocations(identity, addresses, subnets, assigned):
    """Only explicit public allocations on this server, including genuine /32s."""
    for entry in addresses:
        uid, subnet = entry.get('network_uuid'), entry.get('subnet_uuid')
        if not uid or not subnet or not identity.get('native_id') or entry.get('resource_uuid') != identity['native_id']:
            continue
        matches = [s for s in subnets if s.get('uuid') == subnet]
        if len(matches) != 1 or matches[0].get('network_uuid') != uid:
            continue
        try:
            ip = ip_address(entry.get('ip'))
            network = ip_network(matches[0].get('subnet'))
            if entry.get('subnet') and ip_network(entry['subnet']) != network:
                continue
        except (ValueError, TypeError):
            continue
        if ip.version == 4 and ip.is_global and ip in network and str(ip) in assigned:
            yield subnet, uid, str(network)
