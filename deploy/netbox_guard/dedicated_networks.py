"""Read-only navigation over Selectel evidence, with NetBox object permissions."""
from ipaddress import ip_address, ip_interface, ip_network
from dcim.models import Device, Interface
from ipam.models import IPAddress, Prefix, VLAN, VLANGroup
from django.urls import reverse
from .models import ProviderIPAMObject, ProviderCreatedObject
from .provider_policy import digest
from .provider_card_display import address_details, link_ports, server_networks
from .selectel_ipam_policy import key


def unique(query):
    candidates = list(query[:2])
    return candidates[0] if len(candidates) == 1 else None


def vlan_links(user, snapshot):
    account = snapshot['identity']['account']
    networks = {row['network'] for row in server_networks(snapshot) if row['network']}
    networks.update(fact['network'] for facts in address_details(snapshot).values()
                    for fact in facts if fact['network'])
    keys = {key(account, 'vlan', uid): uid for uid in networks}
    mappings = ProviderIPAMObject.objects.filter(kind='vlan', key__in=keys)
    mapped = {(m.object_id, m.object_created): keys[m.key] for m in mappings}
    markers = {'component:' + digest([account, [account, 'dedicated-vlan', uid]]): uid
               for uid in networks if uid not in mapped.values()}
    for proof in ProviderCreatedObject.objects.filter(account=account, model_label='ipam.vlan',
                                                       provider_key__in=markers):
        mapped[proof.object_id, proof.object_created] = markers[proof.provider_key]
    result = {}
    for vlan in VLAN.objects.restrict(user, 'view').filter(pk__in=[pk for pk, _ in mapped]):
        uid = mapped.get((vlan.pk, vlan.created))
        if uid:
            result[uid] = dict(vid=vlan.vid, url=vlan.get_absolute_url())
    return result


def ports(user, device):
    snapshot = (device.custom_field_data or {}).get('selectel_inventory') or {}
    identity = snapshot.get('identity') or {}
    if identity.get('kind') != 'dedicated' or not identity.get('account'):
        return []
    return link_ports(snapshot, vlan_links(user, snapshot))


def enrich(user, device, snapshot, rows):
    """Restrict addresses to actual device assignments. Resolve exact subnets in the same VRF."""
    vlans = vlan_links(user, snapshot)
    interfaces = Interface.objects.restrict(user, 'view').filter(device=device)
    addresses = IPAddress.objects.restrict(user, 'view').filter(
        assigned_object_type__app_label='dcim', assigned_object_type__model='interface',
        assigned_object_id__in=interfaces.values('pk'))
    by_ip = {}
    for address in addresses:
        by_ip.setdefault(str(address.address.ip), []).append(address)
    for row in rows:
        matches = by_ip.get(row['address'], [])
        if len(matches) != 1:
            row['url'] = None
            continue
        ip = matches[0]
        row.update(url=ip.get_absolute_url(), ip_id=ip.pk, interface=ip.assigned_object)
        for fact in row['facts']:
            fact['vlan'] = vlans.get(fact['network'])
            try:
                subnet = ip_network(fact['subnet'])
                if ip_address(row['address']) not in subnet:
                    continue
            except (TypeError, ValueError):
                continue
            prefix = unique(Prefix.objects.restrict(user, 'view').filter(
                prefix=str(subnet), vrf_id=ip.vrf_id))
            if prefix:
                fact.update(prefix_url=prefix.get_absolute_url(), prefix_id=prefix.pk)
            if fact['gateway']:
                try:
                    gateway = str(ip_address(fact['gateway']))
                except ValueError:
                    continue
                target = unique(IPAddress.objects.restrict(user, 'view').filter(
                    address__net_host=gateway, vrf_id=ip.vrf_id))
                if target:
                    fact['gateway_url'] = target.get_absolute_url()
    return dict(provider_addresses=rows, provider_links=link_ports(snapshot, vlans),
                interfaces_url=reverse('dcim:device_interfaces', args=[device.pk])
                if user.has_perm('dcim.view_interface') else None)


def related(user, obj):
    """Reverse navigation scoped to a native assignment or an exact reported allocation."""
    kind = obj._meta.model_name
    if kind == 'ipaddress':
        nic = obj.assigned_object
        if not isinstance(nic, Interface) or not user.has_perm('dcim.view_interface', nic):
            return []
        devices = Device.objects.restrict(user, 'view').filter(pk=nic.device_id)
    else:
        from django.db.models import Q
        lookup = Q()
        for scope in ('public', 'private'):
            for section in ('ips', 'subnets'):
                for field in ('subnet', 'network'):
                    lookup |= Q(custom_field_data__contains={'selectel_inventory': {'sections': {
                        scope + '_' + section: {'data': [{field: str(obj.prefix)}]}}}})
        devices = Device.objects.restrict(user, 'view').filter(lookup)
    panels = []
    for device in devices:
        snapshot = (device.custom_field_data or {}).get('selectel_inventory') or {}
        identity = snapshot.get('identity') or {}
        if identity.get('kind') != 'dedicated' or not identity.get('account'):
            continue
        rows = [dict(address=address, facts=facts) for address, facts in address_details(snapshot).items()
                if kind != 'ipaddress' or address == str(ip_interface(str(obj.address)).ip)]
        data = enrich(user, device, snapshot, rows)
        for row in rows:
            row['facts'] = [f for f in row['facts'] if (
                row.get('ip_id') == obj.pk if kind == 'ipaddress' else f.get('prefix_id') == obj.pk)]
        data['provider_addresses'] = [row for row in rows if row['facts']]
        if data['provider_addresses']:
            ids = {f['network'] for row in data['provider_addresses'] for f in row['facts'] if f['network']}
            data['provider_links'] = [p for p in data['provider_links'] if p['network'] in ids]
            panels.append(dict(data, device=device))
    return panels


def project_allocations(user, snapshot, candidates, ensure):
    """Use the ordinary component transaction and proofs. Never write an assignment or a cable."""
    from .provider_components import fresh
    from .provider_card_display import public_allocations
    account = snapshot['identity']['account']
    networks = fresh(snapshot, 'networks') or []
    attached = {link.get('uuid') for port in fresh(snapshot, 'ports') or []
                for link in port.get('networks') or []}
    native = {}
    for network in networks:
        uid, vid = network.get('uuid'), network.get('vlan')
        if not uid or uid not in attached or type(vid) is not int or not 1 <= vid <= 4094:
            continue
        if sum(item.get('uuid') == uid for item in networks) != 1:
            continue
        mapping = ProviderIPAMObject.objects.filter(key=key(account, 'vlan', uid)).first()
        if mapping:
            obj = VLAN.objects.restrict(user, 'view').filter(
                pk=mapping.object_id, created=mapping.object_created, vid=vid).first()
            if obj:
                native[uid] = obj.pk
            continue
        if not (user.has_perm('ipam.add_vlangroup') and user.has_perm('ipam.add_vlan')):
            continue
        slug = 'selectel-dedicated-' + digest([account, uid])[:24]
        group = ensure(VLANGroup, [account, 'dedicated-group', uid],
                       dict(name=f'Selectel {account} {uid}'[:100], slug=slug),
                       VLANGroup.objects.filter(slug=slug))
        if group:
            name = f"Selectel {network.get('network_type') or 'VLAN'} {vid}"
            vlan = ensure(VLAN, [account, 'dedicated-vlan', uid],
                          dict(name=name[:64], vid=vid, group_id=group.pk, status='active'),
                          VLAN.objects.filter(group=group, vid=vid))
            if vlan:
                native[uid] = vlan.pk
    if not user.has_perm('ipam.add_prefix'):
        return
    assigned = {str(ip.address.ip) for ip in candidates if ip.vrf_id is None}
    for subnet, uid, cidr in public_allocations(snapshot['identity'], fresh(snapshot, 'public_ips') or [],
                                                 fresh(snapshot, 'public_subnets') or [], assigned):
        if ProviderIPAMObject.objects.filter(key=key(account, 'prefix', subnet)).exists():
            continue
        fields = dict(prefix=cidr, vrf_id=None, status='active')
        if uid in native:
            fields['vlan_id'] = native[uid]
        ensure(Prefix, [account, 'dedicated-prefix', uid, subnet, cidr], fields,
               Prefix.objects.filter(prefix=cidr, vrf_id=None))
