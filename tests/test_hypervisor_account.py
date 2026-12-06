from types import SimpleNamespace as Record
from unittest.mock import Mock

import pytest

from netbox_sync.api.onboarding_dto import ConnectionRequest
from netbox_sync.hypervisor_account import esxi_account, login, pve_account, revoke
from netbox_sync.application.onboarding import OnboardingError
from netbox_sync.application.observability import ErrorCode


@pytest.mark.parametrize(
    "provider,mode,realm,expected",
    [
        ("esxi", "domain", "LAB", "LAB\\alice"),
        ("esxi", "local", "", "alice"),
        ("proxmox", "domain", "corp", "alice@corp"),
        ("proxmox", "local", "pam", "alice@pam"),
        ("proxmox", "local", "pve", "alice@pve"),
    ],
)
def test_one_time_login(provider, mode, realm, expected):
    dto = ConnectionRequest(
        source_type=provider,
        address="lab.example.org",
        username="alice",
        secret="sample-only",
        admin_mode=mode,
        realm=realm,
        preview=True,
    )
    assert dto.credentials().username == expected
    assert "sample-only" not in repr(dto) + dto.model_dump_json()


def test_wrong_realm_and_unverified_tls_rejected():
    with pytest.raises(ValueError):
        login("proxmox", "domain", "alice", "pam")
    with pytest.raises(ValueError):
        ConnectionRequest(
            source_type="esxi",
            address="lab.example.org",
            username="alice",
            secret="sample-only",
            admin_mode="local",
            preview=True,
            verify_ssl=False,
        )


def test_pve_role_and_token():
    call = Mock(side_effect=[{"version": "9.1"}, [], None, None, {"value": "sample-token"}])
    assert pve_account(call, "owner", False) == "sample-token"
    assert call.call_args_list[3].kwargs == dict(path="/", users="netbox-sync@pve", roles="PVEAuditor", propagate=1)
    assert call.call_args_list[4].args == ("POST", "/access/users/netbox-sync@pve/token/inventory")


def test_pve_foreign_owner_and_partial_failure():
    call = Mock(side_effect=[{"version": "9.0"}, [{"userid": "netbox-sync@pve", "comment": "other"}]])
    with pytest.raises(PermissionError):
        pve_account(call, "owner", True)
    assert call.call_count == 2
    call = Mock(side_effect=[{"version": "9.0"}, [], None, PermissionError(), None])
    with pytest.raises(PermissionError):
        pve_account(call, "owner", False)
    assert call.call_args.args == ("DELETE", "/access/users/netbox-sync@pve")


def test_esxi_read_only_and_owner():
    pytest.importorskip("pyVmomi")
    content = Mock(about=Record(apiType="HostAgent", version="6.5"))
    content.userDirectory.RetrieveUserGroups.return_value = []
    content.authorizationManager.roleList = [Record(system=True, roleId=-2)]
    assert esxi_account(content, "owner", False)
    permission = content.authorizationManager.SetEntityPermissions.call_args.kwargs["permission"][0]
    assert permission.principal == "netbox-sync" and permission.roleId == -2 and permission.propagate
    user = Record(principal="netbox-sync", fullName="other")
    content.userDirectory.RetrieveUserGroups.return_value = [user]
    with pytest.raises(PermissionError):
        esxi_account(content, "owner", True)
    content.accountManager.RemoveUser.assert_not_called()
    user.fullName = "owner"
    esxi_account(content, "owner", True)
    content.accountManager.RemoveUser.assert_called_once_with(userName="netbox-sync")


def test_unreachable_removal(monkeypatch):
    probe = Mock(side_effect=OnboardingError(ErrorCode.SOURCE_TIMEOUT))
    monkeypatch.setattr("netbox_sync.probe_worker.remote_test_authorized", probe)
    row = dict(
        username="netbox-sync",
        source_type="esxi",
        verify_ssl=True,
        settings={},
        source_instance="esxi-svc-0123456789abcdef",
        address="lab.example.org",
    )
    access = dict(mode="local", realm="", username="alice", password="sample", session="test", revision=1)
    assert revoke(row, access) == "HYPERVISOR_UNAVAILABLE"
    assert probe.call_args.kwargs["account"] == {"action": "remove", "source": row["source_instance"]}
