"""Single-use administrator sessions in the isolated, DNS-pinned probe child."""

import http.client
import json
import re
import secrets
from urllib.parse import urlencode

from .application.onboarding import PendingCredentials

PVE_USER = "netbox-sync@pve"
ESXI_USER = "netbox-sync"


def managed_source(source):
    return bool(re.fullmatch(r"(?:n[0-9a-f]{32}-)?(?:esxi|proxmox)-svc-[a-f0-9]{16}", source))


def login(provider, mode, username, realm):
    if mode not in ("local", "domain") or not re.fullmatch(r"[\w.-]{1,128}", username):
        raise ValueError("Invalid login")
    if provider == "proxmox":
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", realm):
            raise ValueError("Invalid realm")
        if (realm.lower() in ("pam", "pve")) != (mode == "local"):
            raise ValueError("Wrong realm type")
        return f"{username}@{realm}"
    if mode == "local" and not realm:
        return username
    if mode == "domain" and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9.-]{0,127}", realm):
        return realm + "\\" + username
    raise ValueError("Invalid domain")


def pve_session(admin, host, context):
    headers = {"Content-Type": "application/x-www-form-urlencoded"}

    def call(method, endpoint, **fields):
        connection = http.client.HTTPSConnection(host, admin.api_port, context=context, timeout=5)
        try:
            connection.request(method, "/api2/json" + endpoint, urlencode(fields) if fields else None, headers)
            response = connection.getresponse()
            if response.status in (401, 403):
                raise PermissionError()
            if response.status != 200:
                raise ValueError("Provider request failed")
            return json.loads(response.read(65537))["data"]
        finally:
            connection.close()

    ticket = call("POST", "/access/ticket", username=admin.username, password=admin.secret)
    if ticket.get("NeedTFA") or not ticket.get("ticket") or not ticket.get("CSRFPreventionToken"):
        raise PermissionError()
    headers.update(Cookie="PVEAuthCookie=" + ticket["ticket"], CSRFPreventionToken=ticket["CSRFPreventionToken"])
    return call


def pve_account(call, marker, remove):
    if int(call("GET", "/version")["version"].split(".")[0]) < 9:
        raise ValueError("Unsupported Proxmox version")
    users = call("GET", "/access/users")
    current = next((u for u in users if u["userid"] == PVE_USER), None)
    path = "/access/users/" + PVE_USER
    if current is not None:
        if current.get("comment") != marker or not remove:
            raise PermissionError()
        call("DELETE", path)
        return None
    if remove:
        return None
    call("POST", "/access/users", userid=PVE_USER, comment=marker, enable=1)
    try:
        call("PUT", "/access/acl", path="/", users=PVE_USER, roles="PVEAuditor", propagate=1)
        token = call("POST", path + "/token/inventory", privsep=1, comment=marker)
        call("PUT", "/access/acl", path="/", tokens=PVE_USER + "!inventory", roles="PVEAuditor", propagate=1)
        return token["value"]
    except Exception:
        call("DELETE", path)
        raise


def esxi_account(content, marker, remove):
    from pyVmomi import vim

    if content.about.apiType != "HostAgent" or int(content.about.version.split(".")[0]) < 6:
        raise ValueError("Direct ESXi host required")
    manager = content.accountManager
    users = content.userDirectory.RetrieveUserGroups(
        domain=None, searchStr=ESXI_USER, exactMatch=True, findUsers=True, findGroups=False
    )
    if users:
        if len(users) != 1 or users[0].principal != ESXI_USER or users[0].fullName != marker or not remove:
            raise PermissionError()
        manager.RemoveUser(userName=ESXI_USER)
        return None
    if remove:
        return None
    roles = [role for role in content.authorizationManager.roleList if role.system and role.name == "ReadOnly"]
    if len(roles) != 1:
        raise PermissionError()
    password = "Aa7!" + secrets.token_urlsafe(24)
    spec = vim.host.LocalAccountManager.AccountSpecification(id=ESXI_USER, password=password, description=marker)
    manager.CreateUser(user=spec)
    try:
        permission = vim.AuthorizationManager.Permission(
            principal=ESXI_USER, group=False, roleId=roles[0].roleId, propagate=True
        )
        content.authorizationManager.SetEntityPermissions(entity=content.rootFolder, permission=[permission])
    except Exception:
        manager.RemoveUser(userName=ESXI_USER)
        raise
    return password


def change_account(admin, host, context, operation):
    from .api.connection_probe import probe_esxi

    source = operation["source"]
    if not managed_source(source) or not admin.verify_ssl or operation["action"] not in ("create", "remove"):
        raise PermissionError()
    marker = "NetBoxSync-" + source
    remove = operation["action"] == "remove"
    if admin.source_type == "proxmox":
        secret = pve_account(pve_session(admin, host, context), marker, remove)
        username, token = PVE_USER, "inventory"
    else:

        def checked_esxi(content):
            from .host_registration import esxi_anchor
            from .source_preview import esxi

            if not remove and esxi_anchor(esxi(content)) != operation.get("anchor"):
                raise PermissionError()
            return esxi_account(content, marker, remove)

        secret = probe_esxi(admin, host, context, account_action=checked_esxi)
        username, token = ESXI_USER, ""
    if remove:
        return None
    if not isinstance(secret, str) or not secret:
        raise PermissionError()
    return PendingCredentials(admin.source_type, admin.address, True, username, token, secret, admin.port, source)


def revoke(row, access):
    """Only the registered endpoint and marker may be targeted during confirmed removal."""
    from .probe_worker import remote_test_authorized
    from .application.onboarding import OnboardingError
    from .application.observability import ErrorCode

    provider = row["source_type"]
    if row["username"] != (PVE_USER if provider == "proxmox" else ESXI_USER) or not row["verify_ssl"]:
        return "HYPERVISOR_ACCOUNT_REFUSED"
    try:
        user = login(provider, access["mode"], access["username"], access["realm"])
        admin = PendingCredentials(
            provider, row["address"], True, user, "", access["password"], row["settings"].get("api_port")
        )
        result = remote_test_authorized(
            "/run/netbox-sync-probe/worker.sock",
            admin,
            access["session"],
            access["revision"],
            preview=True,
            account={"action": "remove", "source": row["source_instance"]},
        )
        if result == {"removed": True}:
            return None
    except OnboardingError as error:
        if error.code in (ErrorCode.SOURCE_TIMEOUT, ErrorCode.SOURCE_DNS_FAILED, ErrorCode.SOURCE_CONNECTION_FAILED):
            return "HYPERVISOR_UNAVAILABLE"
    except (KeyError, ValueError, TypeError):
        pass
    return "HYPERVISOR_ACCOUNT_REFUSED"
