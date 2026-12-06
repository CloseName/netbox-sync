"""Ephemeral source probe only: no DB, persistent credentials or host control."""

from dataclasses import asdict
from .local_control import serve, request, ControlError
from .application.onboarding import PendingCredentials, OnboardingError
from .application.observability import ErrorCode
from .api.connection_probe import run_connection_test, PROBE_DEADLINE
from .api.egress import EgressPolicy

CODES = frozenset(
    {
        ErrorCode.SOURCE_DNS_FAILED,
        ErrorCode.SOURCE_TIMEOUT,
        ErrorCode.SOURCE_TLS_FAILED,
        ErrorCode.SOURCE_AUTH_FAILED,
        ErrorCode.SOURCE_DESTINATION_DENIED,
        ErrorCode.SOURCE_CONNECTION_FAILED,
        ErrorCode.SOURCE_PERMISSION_DENIED,
        ErrorCode.HOST_IDENTITY_MISSING,
        ErrorCode.HOST_IDENTITY_INVALID,
        ErrorCode.HOST_IDENTITY_INCONSISTENT,
        ErrorCode.HOST_INVENTORY_EMPTY,
    }
)


def handle(payload):
    """Authorize a session-bound probe before running a bounded provider connection test."""

    account = payload.pop("account", None)
    destination_only = payload.pop("destination_only", False)
    if type(destination_only) is not bool:
        raise ControlError("CONTROL_REQUEST_INVALID")
    preview = payload.pop("preview", False)
    if type(preview) is not bool:
        raise ControlError("CONTROL_REQUEST_INVALID")
    if set(payload) == {"credentials", "session", "revision"}:
        from .api.auth import AuthClient

        auth = AuthClient("/run/netbox-sync-auth/worker.sock")
        if account is not None:
            if not preview or destination_only or account.get("action") not in ("create", "remove"):
                raise ControlError("CONTROL_REQUEST_INVALID")
            permission = "source.register" if account["action"] == "create" else "source.remove"
            auth.call("authorize", session=payload["session"], permission=permission, audit=True)
        policy = auth.call("probe.authorize", session=payload["session"], revision=payload["revision"])
        payload = {"credentials": payload["credentials"], "policy": policy["effective"]}
    else:
        # No unauthenticated policy-bearing RPC in the production handler.
        raise ControlError("AUTH_REQUIRED")
    if set(payload) != {"credentials", "policy"}:
        raise ControlError("CONTROL_REQUEST_INVALID")
    try:
        credentials = PendingCredentials(**payload["credentials"])
        policy = EgressPolicy(**payload["policy"])
        if credentials.source_type not in ("esxi", "proxmox") or not isinstance(credentials.verify_ssl, bool):
            raise ValueError()
        result = run_connection_test(
            credentials,
            policy,
            child_uid=10001,
            **({"account": account} if account else {}),
            **({"preview": True} if preview else {}),
            **({"destination_only": True} if destination_only else {}),
        )
        return {"success": True, "preview": result} if preview else {"success": True}
    except OnboardingError as exc:
        return {"error": exc.code.value if exc.code in CODES else ErrorCode.SOURCE_CONNECTION_FAILED.value}
    except Exception:
        return {"error": ErrorCode.SOURCE_CONNECTION_FAILED.value}


def remote_test(path, credentials, policy):
    """Send the legacy policy-bearing probe envelope and normalize its closed failure result."""

    try:
        response = request(
            path, {"credentials": asdict(credentials), "policy": asdict(policy)}, timeout=PROBE_DEADLINE + 3
        )
        result = response["result"]
        if result == {"success": True}:
            return
        code = ErrorCode(result["error"])
        if set(result) != {"error"} or code not in CODES:
            raise ValueError()
    except Exception:
        raise OnboardingError(ErrorCode.SOURCE_CONNECTION_FAILED) from None
    raise OnboardingError(code)


def remote_test_authorized(path, credentials, session, revision, preview=False, destination_only=False, account=None):
    """Request a session-authorized probe, preserving known auth and onboarding failure codes."""

    from .auth_policy import AuthError, CODES as AUTH_CODES

    try:
        result = request(
            path,
            {
                "credentials": asdict(credentials),
                "session": session,
                "revision": revision,
                **({"account": account} if account else {}),
                **({"preview": True} if preview else {}),
                **({"destination_only": True} if destination_only else {}),
            },
            timeout=PROBE_DEADLINE + 3,
        )["result"]
    except ControlError as exc:
        if exc.code in AUTH_CODES:
            raise AuthError(exc.code) from None
        raise OnboardingError(ErrorCode.SOURCE_CONNECTION_FAILED) from None
    if preview and result.get("success") is True and isinstance(result.get("preview"), dict):
        return result["preview"]
    if result == {"success": True}:
        return
    try:
        code = ErrorCode(result["error"])
    except Exception:
        code = ErrorCode.SOURCE_CONNECTION_FAILED
    raise OnboardingError(code if code in CODES else ErrorCode.SOURCE_CONNECTION_FAILED)


if __name__ == "__main__":
    # Serial processing bounds concurrent children; request/read and probe deadlines
    # are enforced independently. SO_PEERCRED allows only the API UID.
    serve("/run/netbox-sync-probe/worker.sock", handle, allowed_uid=10001, additional_uids=(0,))
