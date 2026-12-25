"""One authorized projection per discovered VM page."""

from unittest.mock import patch
import pytest
from netbox_sync import pfsense_control as pf


def test_status_page():
    payload = dict(action="pfsense", operation="statuses", ids=[1, 2], session="test")
    with (
        patch("netbox_sync.api.auth.AuthClient.call") as auth,
        patch.object(pf, "_state_path", side_effect=lambda _, vm: vm),
        patch.object(
            pf,
            "_read_state",
            side_effect=[
                dict(status="RUNNING", started_at=1, key="private", username="hidden", interval_minutes=25),
                dict(status="CONNECTED", sync_enabled=False, address="vm.test", host_key="private"),
            ],
        ),
    ):
        result = pf.handle(None, None, payload)
        auth.assert_called_once_with("authorize", session="test", permission="source.read", audit=False)
        assert result == {
            "1": dict(status="ATTENTION", error="OUTCOME_UNKNOWN", interval_minutes=25),
            "2": dict(status="CONNECTED", sync_enabled=False, address="vm.test"),
        }


@pytest.mark.parametrize("ids", [[0], [False], ["1"], [1] * 51, [2**31]])
def test_invalid_status_page(ids):
    with pytest.raises(pf.ControlError):
        pf.handle(None, None, dict(action="pfsense", operation="statuses", ids=ids, session=None))


def test_page_uses_one_read_and_keeps_vm_identity():
    from types import SimpleNamespace
    from netbox_sync.api.pfsense import with_status

    page = {"count": 22, "items": [{"id": i} for i in range(1, 23)]}
    with patch("netbox_sync.api.pfsense.control", return_value={"result": {"12": {"status": "CONNECTED"}}}) as call:
        result = with_status(page, "socket", SimpleNamespace(cookies={}))
    call.assert_called_once()
    assert call.call_args.args[1]["ids"] == list(range(1, 23))
    assert result["items"][11]["connection"]["status"] == "CONNECTED"
    assert result["items"][12]["connection"]["status"] == "UNAVAILABLE"
