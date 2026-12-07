"""Transfer a complete, closed LEGACY_RETAIN inventory to a fresh ESXi registration."""

from collections import Counter
from uuid import UUID
import re

from django.apps import apps
from django.db.models import Q

from .dependencies import MODELS, MAX_OBJECTS, DependencyGuardBlocked, _database_fence, _digest
from .models import CreationClaim, CreationReceipt, RetirementIntent, RetirementReceipt, SourceClosure
from .service import _permission, _source
from .source_closure import assert_open, namespace_fence


def require(condition, code="OWNERSHIP_CONFLICT"):
    if not condition:
        raise DependencyGuardBlocked(code)


def inventory_keys(manifest, claims):
    """Require exact, complete claims. Matching counts alone are insufficient."""
    rows = manifest.get("retained", [])
    require(manifest.get("format") == 4 and manifest.get("purpose") == "LEGACY_RETAIN")
    require(0 < len(rows) <= MAX_OBJECTS and len(rows) == len(claims))
    keys = {(row["kind"], row["id"]) for row in rows}
    require(all(row.get("present") is True and row.get("claimed") is True for row in rows))
    require(keys == set(claims) and len(keys) == len(rows))
    require(all(kind in MODELS for kind, _ in keys))
    return keys


def replace_owner(records, old, new, anchor, kind):
    """Keep provider identities and manual fields separate from ESXi provenance."""
    if records is None:
        records = []
    require(isinstance(records, list))
    changed = []
    for record in records:
        require(isinstance(record, dict) and record.get("schema") == "v2")
        if record.get("type") == "selectel" and record.get("instance") != old:
            changed.append(record)
            continue
        require(record.get("type") == "esxi" and record.get("instance") == old)
        require(all(isinstance(record.get(field), str) and record[field].strip() for field in ("kind", "external_id")))
        changed.append({**record, "instance": new})
    if kind == "device":
        hosts = [r for r in changed if r.get("type") == "esxi"]
        require(len(hosts) == 1 and hosts[0]["kind"] == "host" and hosts[0]["external_id"] == anchor)
    return changed


def original_names(fields, records, old, new):
    """Move only names attached to a proven ESXi identity, retaining all unrelated names."""
    names = fields.get("sync_original_names")
    if not names:
        return {}
    require(isinstance(names, dict))
    result = dict(names)
    for record in records or []:
        if record.get("instance") != old:
            continue
        key = "esxi/" + old + "/" + record["kind"]
        target = "esxi/" + new + "/" + record["kind"]
        require(target not in result)
        if key in result:
            result[target] = result.pop(key)
    return {"sync_original_names": result} if result != names else {}


def check_parent(kind, obj, keys, cluster):
    if kind == "cluster":
        require(obj.pk == cluster, "PLACEMENT_CHANGED")
    elif kind in ("device", "vm"):
        require(obj.cluster_id == cluster, "PLACEMENT_CHANGED")
        if kind == "vm" and obj.device_id:
            require(("device", obj.device_id) in keys)
    elif kind == "interface":
        require(("device", obj.device_id) in keys)
    elif kind in ("disk", "vminterface"):
        require(("vm", obj.virtual_machine_id) in keys)
    else:
        model = obj.assigned_object_type
        require(
            model is not None
            and any(
                model.model_class() == apps.get_model(MODELS[parent]) and (parent, obj.assigned_object_id) in keys
                for parent in ("interface", "vminterface")
            )
        )


def inspect_inventory(user, request, intent):
    old, new = request["previous"], request["target"]
    cluster = request["cluster_id"]
    claims = {
        (c.resource, c.object_id): c for c in CreationClaim.objects.filter(source_instance=old)[: MAX_OBJECTS + 1]
    }
    keys = inventory_keys(intent.manifest, claims)
    counts = Counter(kind for kind, _ in keys)
    require(counts["cluster"] == counts["device"] == 1 and ("cluster", cluster) in keys)
    require(not CreationClaim.objects.filter(source_instance=new).exists())
    require(not CreationReceipt.objects.filter(source_instance=new).exists())
    changes, evidence = {}, []
    for kind, label in MODELS.items():
        model = apps.get_model(label)
        ids = [pk for resource, pk in keys if resource == kind]
        query = Q(pk__in=ids)
        for source in (old, new):
            query |= Q(custom_field_data__sync_identities__contains=[{"instance": source}])
        if kind == "disk":
            query |= Q(custom_field_data__sync_disk_identity__instance__in=[old, new])
        if kind == "device":
            query |= Q(
                custom_field_data__sync_identities__contains=[
                    {"type": "esxi", "kind": "host", "external_id": request["anchor"]}
                ]
            )
        objects = model.objects.filter(query).order_by("pk")
        if kind in ("ip", "mac"):
            objects = objects.select_related("assigned_object_type")
        rows = list(objects[: len(ids) + 1])
        require([obj.pk for obj in rows] == sorted(ids), "DEPENDENCIES_CHANGED")
        for obj in rows:
            claim = claims[kind, obj.pk]
            require(claim.object_created == obj.created and claim.cluster_id == cluster, "OBJECT_GENERATION_CHANGED")
            require(
                user.has_perm(f"{obj._meta.app_label}.view_{obj._meta.model_name}", obj), "GUARD_OBJECT_VIEW_DENIED"
            )
            check_parent(kind, obj, keys, cluster)
            fields = obj.custom_field_data or {}
            records = fields.get("sync_identities")
            updated = replace_owner(records, old, new, request["anchor"], kind)
            replacements = original_names(fields, records, old, new)
            if records and updated != records:
                replacements["sync_identities"] = updated
            disk = fields.get("sync_disk_identity") if kind == "disk" else None
            if kind == "disk":
                require(isinstance(disk, dict) and disk.get("kind") == "vm-disk" and disk.get("type") == "esxi")
                replacements["sync_disk_identity"] = replace_owner([disk], old, new, request["anchor"], kind)[0]
            if kind == "vm":
                require(any(item.get("type") == "esxi" for item in updated))
            parents = {
                field: getattr(obj, field)
                for field in (
                    "cluster_id",
                    "device_id",
                    "virtual_machine_id",
                    "assigned_object_type_id",
                    "assigned_object_id",
                    "scope_type_id",
                    "scope_id",
                    "site_id",
                )
                if hasattr(obj, field)
            }
            evidence.append((kind, obj.pk, str(obj.created), records, disk, parents))
            if replacements:
                require(user.has_perm(f"{obj._meta.app_label}.change_{obj._meta.model_name}", obj), "PERMISSION_DENIED")
                obj.custom_field_data = {**fields, **replacements}
                changes.setdefault(model, []).append(obj)
    return changes, dict(counts), _digest(evidence)


def transfer(user, data):
    """Review without writes, then atomically commit the reviewed manifest and its replay marker."""
    actor = _permission(user, "retire_retirementintent")
    _permission(user, "audit_retirementintent")
    old, new = _source(data["previous"]), _source(data["target"])
    require(old != new and re.fullmatch(r"(?:n[0-9a-f]{32}-)?esxi-[0-9a-f]{20}", new))
    require(old.partition("esxi-")[0] == new.partition("esxi-")[0])
    require(type(data["cluster_id"]) is int and data["cluster_id"] > 0)
    try:
        nonce = UUID(data["operation_id"])
        require(str(UUID(data["anchor"])) == data["anchor"])
    except (AttributeError, TypeError, ValueError):
        raise DependencyGuardBlocked("REQUEST_INVALID") from None
    closure = SourceClosure.objects.select_related("intent").filter(source_instance=old).first()
    require(closure and closure.intent.source_instance == old)
    _permission(user, "retire_retirementintent", closure.intent)
    _permission(user, "audit_retirementintent", closure.intent)
    require(RetirementReceipt.objects.filter(intent=closure.intent, digest=closure.intent.digest, deleted=[]).exists())
    scope = {
        "format": 5,
        "purpose": "RETAINED_TRANSFER",
        "previous": old,
        "target": new,
        "anchor": data["anchor"],
        "cluster_id": data["cluster_id"],
        "archive": str(closure.intent_id),
    }
    if data["digest"] is None:
        assert_open(new)
        _, counts, evidence = inspect_inventory(user, scope, closure.intent)
        return {"digest": _digest([actor, scope, evidence]), "counts": counts, "status": "REVIEWED"}
    with namespace_fence(old), namespace_fence(new), _database_fence():
        assert_open(new)
        prior = RetirementIntent.objects.filter(pk=nonce).first()
        if prior:
            require(
                prior.actor == actor
                and prior.source_instance == new
                and prior.manifest == scope
                and prior.digest == data["digest"],
                "REQUEST_CONFLICT",
            )
            return {"digest": prior.digest, "status": "TRANSFERRED"}
        changes, counts, evidence = inspect_inventory(user, scope, closure.intent)
        digest = _digest([actor, scope, evidence])
        require(digest == data["digest"], "DEPENDENCIES_CHANGED")
        for model, objects in changes.items():
            model.objects.bulk_update(objects, ["custom_field_data"], batch_size=200)
        moved = CreationClaim.objects.filter(source_instance=old).update(source_instance=new)
        require(moved == sum(counts.values()), "DEPENDENCIES_CHANGED")
        marker = RetirementIntent.objects.create(
            nonce=nonce, actor=actor, source_instance=new, manifest=scope, digest=digest
        )
        _permission(user, "retire_retirementintent", marker)
        return {"digest": digest, "status": "TRANSFERRED"}
