"""Resolve archived ESXi ownership from trusted placement and provider evidence."""

from uuid import UUID, uuid4, uuid5

from psycopg import sql

from ..host_registration import esxi_anchor, identity_placement, legacy_anchor
from ..local_control import ControlError, request
from ..retirement_codes import DEFINITE_REFUSALS
from .catalog import CatalogError

OWNERSHIP = [{"kind": "cluster", "code": "OWNERSHIP_REVIEW_REQUIRED"}]


def predecessor(jobs, anchor, site, cluster=None):
    """Only a verified tombstone in this registry can be a predecessor."""
    with jobs.connect() as connection:
        rows = connection.execute(
            sql.SQL(
                """SELECT s.source_instance, s.settings, s.cluster_name FROM {} s
                JOIN {} a ON a.source_instance=s.source_instance
                JOIN {} t ON t.source_instance=s.source_instance
                WHERE s.source_type='esxi' AND NOT s.enabled AND NOT s.sync_enabled
                  AND a.verified_at IS NOT NULL AND t.restored_at IS NULL
                ORDER BY t.removed_at DESC"""
            ).format(
                *(sql.Identifier(jobs.schema, name) for name in ("sources", "source_archives", "source_tombstones"))
            )
        ).fetchall()
    for row in rows:
        settings = row["settings"]
        saved_site, saved_cluster = identity_placement(settings)
        if (
            legacy_anchor(settings) == anchor
            and saved_site == site
            and saved_cluster
            and (cluster is None or cluster == saved_cluster)
        ):
            return row
    return None


def transfer(jobs, socket, preview, refs, target, *, digest=None, operation=None):
    """The browser cannot select the old source, UUID, or objects to transfer."""
    site = (refs.get("site") or {}).get("id")
    cluster = (refs.get("cluster") or {}).get("id")
    if not jobs or not site or not cluster or not target or preview.get("provider") != "esxi":
        raise CatalogError("CLUSTER_REVIEW_REQUIRED")
    anchor = esxi_anchor(preview)
    archived = predecessor(jobs, anchor, site, cluster)
    if not archived or archived["source_instance"] == target:
        raise CatalogError("CLUSTER_REVIEW_REQUIRED")
    nonce = uuid5(UUID(str(operation)), "retained-transfer:" + target) if operation else uuid4()
    payload = {
        "action": "retained-transfer",
        "previous": archived["source_instance"],
        "target": target,
        "anchor": anchor,
        "cluster_id": cluster,
        "operation_id": str(nonce),
        "digest": digest,
    }
    try:
        value = request(socket, payload, timeout=80)["result"]
    except ControlError as exc:
        if exc.code in DEFINITE_REFUSALS:
            raise CatalogError("CLUSTER_REVIEW_REQUIRED") from None
        raise CatalogError("UNAVAILABLE") from None
    if digest is not None and value != {"status": "TRANSFERRED", "digest": digest}:
        raise CatalogError("UNAVAILABLE")
    return value
