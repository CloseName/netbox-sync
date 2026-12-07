"""Registration must never rely on a name, IP, or user-supplied old source."""

from contextlib import nullcontext
from unittest.mock import Mock
from uuid import uuid4

import pytest

from netbox_sync.api import retained_inventory as inventory
from netbox_sync.api.catalog import CatalogError
from netbox_sync.local_control import ControlError
from netbox_sync.retirement_transport import GuardClient, GuardTransportError

ANCHOR = "00000000-0000-0000-0000-ac1f6b4daa10"
PREVIEW = {"provider": "esxi", "hosts": [{"id": ANCHOR}]}
REFS = {"site": {"id": 2}, "cluster": {"id": 11}}


def jobs():
    connection = Mock()
    connection.execute.return_value.fetchall.return_value = [
        {"source_instance": "old", "settings": {"onboarding_mapping": {**PREVIEW, "references": REFS}}}
    ]
    store = Mock(schema="sync")
    store.connect.return_value = nullcontext(connection)
    return store


@pytest.mark.parametrize("preview,refs,target", [
    ({"provider": "proxmox"}, REFS, "new"),
    ({"provider": "esxi", "hosts": [{"id": str(uuid4())}]}, REFS, "new"),
    (PREVIEW, {**REFS, "cluster": {"id": 26}}, "new"),
    (PREVIEW, {**REFS, "site": {"id": 3}}, "new"),
    (PREVIEW, REFS, "old"),
])
def test_mismatch_never_requests_transfer(monkeypatch, preview, refs, target):
    call = Mock()
    monkeypatch.setattr(inventory, "request", call)
    with pytest.raises(CatalogError):
        inventory.transfer(jobs(), "socket", preview, refs, target)
    call.assert_not_called()


def test_lost_response_replays_same_registration(monkeypatch):
    digest = "a" * 64
    result = {"status": "TRANSFERRED", "digest": digest}
    call = Mock(side_effect=[ControlError("RETIREMENT_UNCERTAIN"), {"result": result}])
    monkeypatch.setattr(inventory, "request", call)
    operation = uuid4()
    with pytest.raises(CatalogError, match="UNAVAILABLE"):
        inventory.transfer(jobs(), "socket", PREVIEW, REFS, "new", digest=digest, operation=operation)
    assert inventory.transfer(jobs(), "socket", PREVIEW, REFS, "new", digest=digest, operation=operation) == result
    assert call.call_args_list[0] == call.call_args_list[1]
    payload = call.call_args.args[1]
    assert (payload["previous"], payload["cluster_id"], payload["anchor"]) == ("old", 11, ANCHOR)


def test_wrong_digest_cannot_finish_registration():
    client = Mock()
    client._request.return_value = {"status": "TRANSFERRED", "digest": "b" * 64}
    with pytest.raises(GuardTransportError):
        GuardClient.transfer_retained(client, {"digest": "a" * 64})
