"""Read direct public-port parameters separately from authoritative Neutron datasets."""
from collections import defaultdict
from http.client import HTTPException
from ipaddress import IPv4Address, IPv4Network
import re
from uuid import UUID

from .client import AuditError, validate_url

# Account-wide, including unsuccessful observations. The private state is bounded.
MAX_OBSERVATIONS = 32
PRIVATE = tuple(map(IPv4Network, ('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16')))


def endpoint(catalog, region):
    """Only use a unique public catalog entry at the documented regional origin."""
    expected = f'https://{region}.cloud.api.selcloud.ru/public-network'
    urls = set()
    for service in catalog:
        for ep in service.get('endpoints', []):
            if (ep.get('interface') != 'public' or (ep.get('region_id') or ep.get('region')) != region):
                continue
            url = ep.get('url')
            if not isinstance(url, str):
                continue
            base = url.rstrip('/').removesuffix('/v1')
            if base.endswith('/public-network') or service.get('type') == 'public-network':
                urls.add(base)
    if urls != {expected}:
        raise AuditError('PUBLIC_ENDPOINT_UNRESOLVED')
    validate_url(expected)
    return expected + '/v1/public_ports/'


def valid_id(value):
    return isinstance(value, str) and re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}', value)


def same_project(value, project):
    return (isinstance(value, str) and (valid_id(value) or re.fullmatch('[a-f0-9]{32}', value))
            and UUID(value) == UUID(project))


def parameters(response, row):
    data = response.get('port') if isinstance(response, dict) else None
    if not isinstance(data, dict):
        raise AuditError('UNEXPECTED_RESPONSE_SHAPE')
    if (data.get('id') != row['port_id'] or data.get('network_id') != row['network_id']
            or data.get('ip_address') != row['ip_address']
            or not same_project(data.get('project_id'), row['project'])):
        raise AuditError('PUBLIC_PORT_MISMATCH')
    cidr, gateway = data.get('subnet'), data.get('gateway')
    try:
        if not isinstance(cidr, str) or not isinstance(gateway, str):
            raise ValueError
        net, gw, ip = IPv4Network(cidr), IPv4Address(gateway), IPv4Address(row['ip_address'])
        if (not net.prefixlen or str(net) != cidr or ip not in net or gw not in net or ip == gw
                or {ip, gw} & {net.network_address, net.broadcast_address}):
            raise ValueError
    except ValueError:
        raise AuditError('PUBLIC_PARAMETERS_INVALID') from None
    return dict(subnet=cidr, gateway=gateway)


def candidates(datasets, project, region):
    """Require fresh, unambiguous Neutron and Nova input in the same scope."""
    groups = defaultdict(list)
    for ds in datasets:
        if ds['project'] == project and ds['region'] == region:
            groups[ds['service'], ds['kind']].append(ds)

    def fresh(service, kind):
        group = groups[service, kind]
        if len(group) != 1 or group[0]['status'] != 'collected':
            return None
        return group[0]['items']

    ports, servers = fresh('network', 'ports'), fresh('compute', 'servers')
    if not ports or not servers:
        return
    networks, subnets = fresh('network', 'networks'), fresh('network', 'subnets')
    if networks is None or subnets is None:
        return
    devices = {s['id'] for s in servers if valid_id(s.get('id'))}
    visible = {n['id'] for n in networks if valid_id(n.get('id'))}
    known_subnets = {s['id'] for s in subnets if valid_id(s.get('id'))}
    linked = {(s['network_id'], s['id']) for s in subnets
              if valid_id(s.get('network_id')) and valid_id(s.get('id'))}
    unique = {}
    for port in ports:
        ident = port.get('id')
        if valid_id(ident) and unique.setdefault(ident, port) != port:
            unique[ident] = None
    for ident, port in unique.items():
        if not port or not valid_id(port.get('device_id')) or port['device_id'] not in devices:
            continue
        network = port.get('network_id')
        owners = [port[k] for k in ('project_id', 'tenant_id') if k in port]
        if not valid_id(network) or not owners or not all(same_project(owner, project) for owner in owners):
            continue
        fixed = port.get('fixed_ips')
        if not isinstance(fixed, list) or len(fixed) != 1 or not isinstance(fixed[0], dict):
            continue
        subnet, ip = fixed[0].get('subnet_id'), fixed[0].get('ip_address')
        if not valid_id(subnet) or not isinstance(ip, str):
            continue
        if subnet in known_subnets and ((network, subnet) not in linked or network in visible):
            continue
        try:
            address = IPv4Address(ip)
        except ValueError:
            continue
        if any(address in net for net in PRIVATE) or address.is_loopback or address.is_multicast or address.is_link_local:
            continue
        yield dict(source='public-network', project=project, region=region, port_id=ident,
                   device_id=port['device_id'], network_id=network, subnet_id=subnet, ip_address=ip)


def collect_public_ports(collector, token, catalog, project, datasets):
    """One bounded GET per candidate. Never synthesize networks or subnets."""
    if not isinstance(project, str) or not (valid_id(project) or re.fullmatch('[a-f0-9]{32}', project)):
        return
    regions = {d['region'] for d in datasets if d['service'] == 'network' and d['kind'] == 'ports'}
    for region in sorted(regions):
        if not re.fullmatch('[a-z0-9-]{1,32}', region):
            continue
        for row in candidates(datasets, project, region):
            report = collector.document.setdefault('public_port_evidence', {'observations': [], 'omitted': 0})
            if len(report['observations']) >= MAX_OBSERVATIONS:
                report['omitted'] += 1
                continue
            try:
                url = endpoint(catalog, region) + row['port_id']
                response, _ = collector.client.request(url, token)
                row.update(status='collected', **parameters(response, row))
            except AuditError as exc:
                row['status'] = str(exc)
            except (OSError, EOFError, HTTPException):
                row['status'] = 'CONNECTION_FAILED'
            report['observations'].append(row)
