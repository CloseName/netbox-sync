"""Exercise closed ESXi inventory transfer only in the disposable NetBox database."""

import runpy
from pathlib import Path
from uuid import uuid4
from unittest.mock import patch

runpy.run_path(str(Path(__file__).with_name("netbox_model_scope_scenario.py")))
from django.contrib.auth import get_user_model
from django.db import connection
from dcim.models import Device, DeviceRole, DeviceType, Interface, MACAddress, Manufacturer, Site
from ipam.models import IPAddress
from virtualization.models import Cluster, ClusterType, VirtualMachine, VMInterface, VirtualDisk
from netbox_guard.dependencies import DependencyGuardBlocked
from netbox_guard.models import CreationClaim, SourceClosure, RetirementIntent
from netbox_guard.source_closure import review_archive, archive_source
from netbox_guard.retained_transfer import transfer
from netbox_guard.provider_service import review_binding, apply_binding
from netbox_guard.models import ProviderBinding
from netbox_guard.provider_schema import configure_provider_fields

assert connection.settings_dict["NAME"] == "netbox_sync_guard_test"
assert connection.settings_dict["HOST"] == "127.0.0.1"
tag = "restore-" + uuid4().hex[:10]
user = get_user_model().objects.create(username=tag, is_superuser=True, is_active=True)
old = "esxi-" + uuid4().hex[:20]
new = "esxi-" + uuid4().hex[:20]
anchor = str(uuid4())
site = Site.objects.create(name=tag, slug=tag)
manufacturer = Manufacturer.objects.create(name=tag, slug=tag)
dtype = DeviceType.objects.create(manufacturer=manufacturer, model=tag, slug=tag)
role = DeviceRole.objects.create(name=tag, slug=tag)
cluster = Cluster.objects.create(name=tag, type=ClusterType.objects.create(name=tag, slug=tag), scope=site)
claims = []


def identity(kind, external):
    return dict(schema="v2", type="esxi", instance=old, kind=kind, external_id=external)


def owned(kind, obj):
    claims.append(CreationClaim(resource=kind, object_id=obj.pk, source_instance=old,
                                cluster_id=cluster.pk, object_created=obj.created))
    return obj


configure_provider_fields()
owned("cluster", cluster)
host = owned("device", Device.objects.create(
    name=tag, site=site, cluster=cluster, device_type=dtype, role=role, comments="manual"))
binding = dict(resource="device", object_id=host.pk, serial="SN123", reason="Confirmed fixture",
               evidence_digest="a" * 64, identity=dict(account="fixture", kind="dedicated", native_id=tag,
                                                       project="", region=""))
apply_binding(user, uuid4(), binding, review_binding(user, binding)["fingerprint"])
host.refresh_from_db()
host.custom_field_data.update({"sync_identities": [identity("host", anchor)],
                       "hypervisor_version": "6.5", "sync_original_names": {f"esxi/{old}/host": "original"}})
host.save()
provider_refs = host.custom_field_data["selectel_refs"]
binding_id = ProviderBinding.objects.get(resource="device", object_id=host.pk).pk
vmk = owned("interface", Interface.objects.create(name="vmk0", type="virtual", device=host,
            custom_field_data={"sync_identities": [identity("host-nic", anchor + ":vmk0")]}))
vms = [owned("vm", VirtualMachine.objects.create(name=f"{tag}-{n}", cluster=cluster, device=host,
       custom_field_data={"sync_identities": [identity("vm", str(n))]})) for n in range(72)]
disks = [owned("disk", VirtualDisk.objects.create(virtual_machine=vms[n], name="disk", size=1024,
         custom_field_data={"sync_disk_identity": identity("vm-disk", f"{n}:disk")})) for n in range(70)]
nics = [owned("vminterface", VMInterface.objects.create(virtual_machine=vms[n % 72], name=f"nic-{n}",
        custom_field_data={"sync_identities": [identity("vm-nic", f"{n % 72}:{n}")]})) for n in range(105)]
for n in range(101):
    owned("mac", MACAddress.objects.create(mac_address=f"02:01:02:03:04:{n:02x}", assigned_object=nics[n]))
for n in range(60):
    ip = owned("ip", IPAddress.objects.create(address=f"198.51.100.{n+1}/24", assigned_object=nics[n] if n else vmk))
    if not n:
        host.primary_ip4 = ip
        host.save()
CreationClaim.objects.bulk_create(claims)
assert len(claims) == 411
intent = review_archive(user, uuid4(), old)
archive_source(user, intent.pk, intent.digest)
body = dict(previous=old, target=new, anchor=anchor, cluster_id=cluster.pk, operation_id=str(uuid4()), digest=None)


def refuse(data):
    try:
        transfer(user, data)
    except DependencyGuardBlocked:
        return
    raise AssertionError("expected ownership refusal")


refuse({**body, "anchor": str(uuid4())})
proof = transfer(user, body)
assert sum(proof["counts"].values()) == 411
body["digest"] = proof["digest"]
refuse({**body, "digest": "0" * 64})
claim = CreationClaim.objects.get(resource="vm", object_id=vms[0].pk)
claim.source_instance = "foreign"
claim.save()
refuse(body)
claim.source_instance = old
claim.save()
with patch.object(RetirementIntent.objects, "create", side_effect=RuntimeError("simulate late failure")):
    try:
        transfer(user, body)
    except RuntimeError as error:
        assert str(error) == "simulate late failure"
    else:
        raise AssertionError("failure was not injected")
host.refresh_from_db()
assert host.custom_field_data["sync_identities"][0]["instance"] == old
assert CreationClaim.objects.filter(source_instance=old).count() == 411
host.comments = "manual edit after review"
host.save()
done = transfer(user, body)
assert done["status"] == "TRANSFERRED" and transfer(user, body) == done
assert SourceClosure.objects.filter(source_instance=old).exists()
assert not CreationClaim.objects.filter(source_instance=old).exists()
assert set(CreationClaim.objects.filter(source_instance=new).values_list("resource", "object_id")) == {
    (item.resource, item.object_id) for item in claims}
for obj in (host, vmk, *vms, *nics):
    obj.refresh_from_db()
    assert obj.custom_field_data["sync_identities"][0]["instance"] == new
for disk in disks:
    disk.refresh_from_db()
    assert disk.custom_field_data["sync_disk_identity"]["instance"] == new
assert host.comments == "manual edit after review" and host.primary_ip4.assigned_object_id == vmk.pk
assert host.custom_field_data["sync_original_names"] == {f"esxi/{new}/host": "original"}
assert host.custom_field_data["selectel_refs"] == provider_refs and host.serial == "SN123"
assert ProviderBinding.objects.get(resource="device", object_id=host.pk).pk == binding_id
print("ESXi LEGACY_RETAIN: 411 IDs, conflict, rollback, retry, notes and provider data OK")
