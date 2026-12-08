from types import SimpleNamespace as Record
from unittest.mock import Mock

import pytest

from netbox_sync.api.onboarding_dto import ConnectionRequest
from netbox_sync.hypervisor_account import ExistingCollector, esxi_account, login, pve_account, revoke
from netbox_sync.application.onboarding import OnboardingError
from netbox_sync.application.observability import ErrorCode


def test_existing_esxi_account_needs_explicit_confirmation_and_matching_marker():
    pytest.importorskip("pyVmomi")
    marker = "NetBoxSync-esxi-svc-0123456789abcdef"
    content = Mock(about=Record(apiType="HostAgent", version="8.0"))
    content.userDirectory.RetrieveUserGroups.return_value = [Record(principal="netbox-sync", fullName=marker)]
    auth = content.authorizationManager
    auth.roleList = [Record(system=True, roleId=-2, name="ReadOnly")]
    auth.RetrieveAllPermissions.return_value = []
    with pytest.raises(ExistingCollector):
        esxi_account(content, marker, False)
    with pytest.raises(PermissionError):
        esxi_account(content, marker[:-1] + "1", False, rotate=True)
    content.accountManager.UpdateUser.assert_not_called()
    password = esxi_account(content, marker, False, rotate=True)
    assert content.accountManager.UpdateUser.call_args.kwargs["user"].password == password
    content.accountManager.CreateUser.assert_not_called()
    content.accountManager.RemoveUser.assert_not_called()
    auth.RetrieveAllPermissions.return_value = [Record(principal="netbox-sync", group=False, roleId=-1)]
    with pytest.raises(PermissionError):
        esxi_account(content, marker, False, rotate=True)
    assert content.accountManager.UpdateUser.call_count == 1


def test_proxmox_confirmation_reissues_only_owned_token():
    marker = "NetBoxSync-proxmox-svc-0123456789abcdef"
    initial = [{"version": "9.0"}, [{"userid": "netbox-sync@pve", "comment": marker}]]
    check = Mock(side_effect=initial)
    with pytest.raises(ExistingCollector):
        pve_account(check, marker, False)
    assert all(c.args[0] == "GET" for c in check.call_args_list)
    foreign = Mock(side_effect=initial + [[{"tokenid": "inventory", "comment": "unmanaged"}]])
    with pytest.raises(PermissionError):
        pve_account(foreign, marker, False, rotate=True)
    assert all(c.args[0] == "GET" for c in foreign.call_args_list)
    call = Mock(side_effect=initial + [[{"tokenid": "inventory", "comment": marker}],
                                      None, None, {"value": "new"}, None])
    assert pve_account(call, marker, False, rotate=True) == "new"
    assert [c.args for c in call.call_args_list if c.args[0] == "DELETE"] == [
        ("DELETE", "/access/users/netbox-sync@pve/token/inventory")
    ]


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
    call = Mock(side_effect=[{"version": "9.1"}, [], None, None, {"value": "sample-token"}, None])
    assert pve_account(call, "owner", False) == "sample-token"
    assert call.call_args_list[3].kwargs == dict(path="/", users="netbox-sync@pve", roles="PVEAuditor", propagate=1)
    assert call.call_args_list[4].kwargs["privsep"] == 1
    assert call.call_args_list[5].kwargs["tokens"] == "netbox-sync@pve!inventory"
    assert call.call_args_list[5].kwargs["roles"] == "PVEAuditor"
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
    content.authorizationManager.roleList = [Record(system=True, roleId=-2, name="ReadOnly")]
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


def test_unreachable_only_pauses_schedule_before_dispatch(monkeypatch):
    from contextlib import nullcontext
    from netbox_sync.retirement_journal import RetirementJournal
    from psycopg import sql

    source = "esxi-svc-0123456789abcdef"
    connection = Mock()
    connection.execute.return_value.fetchall.return_value = []
    store = Mock(schema="test")
    store.connect.return_value = nullcontext(connection)
    store.table.side_effect = lambda name: sql.Identifier(name)
    journal = RetirementJournal(store)
    monkeypatch.setattr("netbox_sync.retirement_journal.source_gate", lambda *a, **kw: nullcontext())
    monkeypatch.setattr("netbox_sync.hypervisor_account.revoke", lambda row, access: "HYPERVISOR_UNAVAILABLE")
    record = dict(
        state="READY",
        revision="test",
        plan=dict(removal_generation=2, remote=dict(digest="review", manifest={"format": 2})),
    )
    monkeypatch.setattr(journal, "_record", lambda *a: record)
    monkeypatch.setattr(journal, "_guard", lambda *a, **kw: ({"name": "lab"}, 1, 2))
    result, dispatch = journal.begin(source, "op", "actor", "review", "lab", True, account_access={"mode": "local"})
    assert not dispatch and result["safe_code"] == "HYPERVISOR_UNAVAILABLE"
    writes = [
        args.args[0].as_string()
        for args in connection.execute.call_args_list
        if args.args[0].as_string().startswith("UPDATE")
    ]
    assert writes == ['UPDATE "sources" SET sync_enabled=false WHERE source_instance=%s']


def test_managed_receipt_cannot_register_another_source():
    from netbox_sync.application.onboarding import PendingCredentials, EphemeralOnboardingStore

    store = EphemeralOnboardingStore()
    creds = PendingCredentials(
        "esxi", "lab.example.org", True, "netbox-sync", "", "test", 443, "esxi-svc-0123456789abcdef"
    )
    token = store.issue(creds)
    try:
        with pytest.raises(OnboardingError):
            store.check_binding(Record(onboarding_token=token, source_instance="another"))
    finally:
        store.discard(token)
