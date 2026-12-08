"""Private worker transport for the optional pinned NetBox guard protocol.

No automatic retries and no ordinary DELETE. Callers persist the nonce/namespace
and intent before mutation and retain their source gate and shared apply lock.
This module alone does not authorize a source retirement.
"""

import json
import re
from urllib.parse import urlsplit
from uuid import UUID
import requests
from .selectel_diagnostic import atomic_refusal, diagnostic

MAX_RESPONSE = 2 * 1024 * 1024

GUARD_CODES = {
    "RETIREMENT_DEADLINE",
    "DEPENDENCY_DATABASE_REFUSAL",
    "SOURCE_OBJECTS_REMAIN",
    "OWNED_OBJECT_OUTSIDE_PLACEMENT",
    "OBJECT_MISSING",
    "SOURCE_NAMESPACE_CLOSED",
    "SOURCE_NAMESPACE_BUSY",
    "PERMISSION_DENIED",
    "GUARD_INSTANCE_CHANGED",
    "REQUEST_CONFLICT",
    "OBJECT_INVALID",
    "OBJECT_FIELDS_UNSUPPORTED",
    "REQUEST_INVALID",
    "REQUEST_TOO_LARGE",
    "OWNERSHIP_CONFLICT",
    "PLACEMENT_CHANGED",
    "CREATION_OWNERSHIP_UNPROVEN",
    "DEPENDENCIES_CHANGED",
    "OBJECT_GENERATION_CHANGED",
    "EXTERNAL_FIELD_UPDATE",
    "PROTECTED_DEPENDENCY",
    "REQUEST_NOT_FOUND",
    "AUTHENTICATION_REQUIRED",
    "REQUEST_REFUSED",
    "TOKEN_WRITE_REQUIRED",
    "GUARD_AUDIT_PERMISSION_REQUIRED",
    "GUARD_SOURCE_SCOPE_DENIED",
    "GUARD_OBJECT_VIEW_DENIED",
} | {
    "INVALID_SOURCE",
    "INVALID_CREATE",
    "UNSAVED_REFERENCE",
    "INVALID_CREATE_VALUE",
    "CREATED_OBJECT_NO_LONGER_OWNED",
    "PLACEMENT_UNPROVEN",
}
RESOURCES = frozenset(("cluster", "device", "vm", "interface", "vminterface", "disk", "ip", "mac"))


def safe_guard_detail(value):
    """Project only known guard codes, bounded HTTP status, resources and UUID references."""

    if not isinstance(value, dict):
        return {}
    result = {}
    if isinstance(value.get("code"), str) and value["code"] in GUARD_CODES:
        result["code"] = value["code"]
    if type(value.get("http_status")) is int and 100 <= value["http_status"] <= 599:
        result["http_status"] = value["http_status"]
    if isinstance(value.get("resource"), str) and value["resource"] in RESOURCES:
        result["resource"] = value["resource"]
    for key in ("nonce", "run_id"):
        try:
            result[key] = str(UUID(str(value[key])))
        except (KeyError, ValueError, TypeError, AttributeError):
            pass
    return result


class GuardTransportError(RuntimeError):
    """Guard failure with explicit mutation uncertainty and sanitized context."""

    def __init__(self, code, *, uncertain=False, detail=None):
        """Bind the protocol code, uncertainty flag and filtered guard details."""

        self.code = code
        self.uncertain = uncertain
        self.guard_detail = safe_guard_detail(detail)
        self.guard_detail.update(diagnostic(detail))
        super().__init__(code)


class GuardClient:
    """No-retry HTTPS adapter for the pinned optional guard protocol and instance."""

    def __init__(self, session, base_url, authorization, instance):
        """Validate HTTPS origin, verified session, authorization header and guard instance UUID."""

        parsed = urlsplit(base_url)
        if (
            parsed.scheme != "https"
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or parsed.path not in ("", "/")
        ):
            raise GuardTransportError("GUARD_URL_INVALID")
        if session.verify is False or session.trust_env:
            raise GuardTransportError("GUARD_TLS_REQUIRED")
        if not isinstance(authorization, str) or not authorization or any(c in authorization for c in "\r\n"):
            raise GuardTransportError("GUARD_AUTH_INVALID")
        self.session = session
        self.url = base_url.rstrip("/") + "/api/plugins/netbox-sync-guard/"
        self.headers = {"Authorization": authorization, "X-Netbox-Sync-Guard-Instance": str(UUID(instance))}
        self.instance = str(UUID(instance))

    def _request(self, method, path, body=None):
        """Send one bounded request and distinguish known refusals from uncertain mutations."""

        mutation = method == "POST"
        try:
            with self.session.request(
                method,
                self.url + path,
                json=body,
                headers=self.headers,
                timeout=(3, 75 if path == "providers/account-import/" else 45 if path.startswith("sources/") else 15),
                allow_redirects=False,
                stream=True,
            ) as response:
                context = {
                    "http_status": response.status_code,
                    "resource": (body or {}).get("resource"),
                    "nonce": (body or {}).get("nonce"),
                }
                raw = bytearray()
                for part in response.iter_content(8192):
                    raw.extend(part)
                    if len(raw) > MAX_RESPONSE:
                        raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=mutation, detail=context)
                try:
                    value = json.loads(raw)
                except (ValueError, UnicodeError):
                    raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=mutation, detail=context) from None
                if not isinstance(value, dict):
                    raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=mutation, detail=context)
                if response.status_code not in (200, 201):
                    # Remote text is never a diagnostic. Only known, bounded protocol
                    # refusals prove no mutation; 5xx/redirects/connection loss do not.
                    code = value.get("code")

                    account_refused = atomic_refusal(method, path, response.status_code, value, body)
                    refused = account_refused or (
                        response.status_code in (400, 401, 403, 404, 409)
                        and isinstance(code, str)
                        and code in GUARD_CODES
                    )
                    raise GuardTransportError(
                        code if refused else "GUARD_RESPONSE_UNCONFIRMED",
                        uncertain=mutation and not refused,
                        detail={**context, "code": code, **(diagnostic(value) if account_refused else {})},
                    )
                return value
        except requests.exceptions.SSLError:
            raise GuardTransportError("GUARD_TLS_FAILED", uncertain=mutation) from None
        except requests.exceptions.Timeout:
            raise GuardTransportError("GUARD_TIMEOUT", uncertain=mutation) from None
        except requests.RequestException:
            raise GuardTransportError("GUARD_CONNECTION_FAILED", uncertain=mutation) from None

    def capabilities(self):
        """Require the pinned protocol, NetBox version, instance and atomic receipt capabilities."""

        value = self._request("GET", "capabilities/")
        if (
            value.get("protocol") != 1
            or value.get("guard_instance") != self.instance
            or value.get("netbox_version") != "4.7.0"
            or any(
                value.get(key) is not True
                for key in ("atomic_dependency_guard", "creation_receipts", "retirement_receipts")
            )
        ):
            raise GuardTransportError("GUARD_CAPABILITY_MISMATCH")
        return value

    @staticmethod
    def _nonce(value):
        """Normalize a request nonce to canonical UUID text."""

        return str(UUID(str(value)))

    def create(self, nonce, source, resource, cluster, data):
        """Send a guarded creation intent and require a positive integer object identifier."""

        value = self._request(
            "POST",
            "objects/create/",
            {
                "nonce": self._nonce(nonce),
                "source_instance": source,
                "resource": resource,
                "cluster_id": cluster,
                "data": data,
            },
        )
        if type(value.get("id")) is not int or value["id"] <= 0:
            raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=True)
        return value

    def creation_receipt(self, nonce, source, resource, cluster, data):
        """Verify the original wire intent via GET, without a second CREATE."""
        import hashlib

        def digest(value):
            return hashlib.sha256(
                json.dumps(value, sort_keys=True, separators=(",", ":"), default=str).encode()
            ).hexdigest()

        nonce = self._nonce(nonce)
        body = {"nonce": nonce, "source_instance": source, "resource": resource, "cluster_id": cluster, "data": data}
        expected = digest([source, resource, {"wire": digest(body)}, cluster])
        value = self._request("GET", "objects/receipts/" + nonce + "/")
        obj = value.get("object")
        if (
            value.get("nonce") != nonce
            or value.get("source_instance") != source
            or value.get("resource") != resource
            or value.get("digest") != expected
            or not isinstance(obj, dict)
            or type(obj.get("id")) is not int
            or obj["id"] <= 0
        ):
            raise GuardTransportError("GUARD_RESPONSE_INVALID")
        return obj

    def review(self, nonce, source, cluster, root):
        """Request object retirement review and verify nonce, source, cluster and root."""

        nonce = self._nonce(nonce)
        value = self._request(
            "POST",
            "retirements/review/",
            {"nonce": nonce, "source_instance": source, "cluster_id": cluster, "root": list(root)},
        )
        self._receipt(value, nonce)
        if (
            value.get("source_instance") != source
            or value["manifest"].get("cluster_id") != cluster
            or value["manifest"].get("roots") != [list(root)]
        ):
            raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=True)
        return value

    def receipt(self, nonce):
        """Read and validate an existing retirement receipt without repeating execution."""

        nonce = self._nonce(nonce)
        value = self._request("GET", "retirements/" + nonce + "/")
        self._receipt(value, nonce)
        return value

    def execute(self, nonce, digest):
        """Execute a digest-bound object retirement and require a matching successful receipt."""

        nonce = self._nonce(nonce)
        if not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
            raise GuardTransportError("GUARD_DIGEST_INVALID")
        value = self._request("POST", "retirements/execute/", {"nonce": nonce, "digest": digest})
        self._receipt(value, nonce, uncertain=True)
        if value["digest"] != digest or value["status"] != "SUCCEEDED":
            raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=True)
        return value

    def audit_source(self, source, nonce):
        """Verify a bounded source audit digest without treating it as proof of past outcomes."""

        # Kept dependency-free: the pinned transport is also loaded by the guard's
        # isolated compatibility probe without importing the Sync application.
        import hashlib

        if not isinstance(source, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,127}", source):
            raise GuardTransportError("GUARD_RESPONSE_INVALID")
        value = self._request("POST", "sources/" + source + "/audit/", {"nonce": self._nonce(nonce)})
        checked = dict(value)
        digest = checked.pop("digest", None)
        expected = hashlib.sha256(json.dumps(checked, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
        if (
            value.get("source_instance") != source
            or value.get("historical_outcome") != "UNPROVED"
            or not isinstance(value.get("objects"), list)
            or len(value["objects"]) > 10000
            or expected != digest
        ):
            raise GuardTransportError("GUARD_RESPONSE_INVALID")
        return value

    def transfer_retained(self, body):
        """Only an exact committed receipt may unblock the local continuation."""
        value = self._request("POST", "sources/retained-transfer/", body)
        if body["digest"] is None:
            counts = value.get("counts")
            if (
                value.get("status") != "REVIEWED"
                or not isinstance(counts, dict)
                or not set(counts).issubset(RESOURCES)
                or counts.get("device") != 1
                or any(type(n) is not int or n < 1 for n in counts.values())
                or not re.fullmatch("[0-9a-f]{64}", str(value.get("digest")))
            ):
                raise GuardTransportError("GUARD_RESPONSE_INVALID")
        elif value != {"status": "TRANSFERRED", "digest": body["digest"]}:
            raise GuardTransportError("GUARD_RESPONSE_UNCONFIRMED", uncertain=True)
        return value

    def namespace_state(self, source):
        """Read an exact source-namespace state only after capability confirmation."""

        if not isinstance(source, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,127}", source):
            raise GuardTransportError("GUARD_RESPONSE_INVALID")
        if self.capabilities().get("source_namespace_state") is not True:
            raise GuardTransportError("GUARD_CAPABILITY_MISMATCH")
        value = self._request("GET", "sources/" + source + "/state/")
        if (
            set(value) != {"source_instance", "closed"}
            or value["source_instance"] != source
            or type(value["closed"]) is not bool
        ):
            raise GuardTransportError("GUARD_RESPONSE_INVALID")
        return value

    def review_source(self, nonce, source, cluster):
        """Review source retirement and validate its format-two manifest and cluster."""

        nonce = self._nonce(nonce)
        value = self._request(
            "POST", "sources/review/", {"nonce": nonce, "source_instance": source, "cluster_id": cluster}
        )
        self._receipt(value, nonce)
        if (
            value.get("source_instance") != source
            or value["manifest"].get("format") != 2
            or value["manifest"].get("cluster_id") != cluster
        ):
            raise GuardTransportError("GUARD_RESPONSE_INVALID")
        return value

    def execute_source(self, nonce, digest):
        """Execute source retirement and require a matching successful format-two receipt."""

        nonce = self._nonce(nonce)
        if not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
            raise GuardTransportError("GUARD_DIGEST_INVALID")
        value = self._request("POST", "sources/execute/", {"nonce": nonce, "digest": digest})
        self._receipt(value, nonce, uncertain=True)
        if value["digest"] != digest or value["status"] != "SUCCEEDED" or value["manifest"].get("format") != 2:
            raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=True)
        return value

    def archive_review(self, nonce, source):
        """Review source archive and validate its source-bound format-four manifest."""

        nonce = self._nonce(nonce)
        value = self._request("POST", "sources/archive-review/", {"nonce": nonce, "source_instance": source})
        self._receipt(value, nonce)
        if value.get("source_instance") != source or value["manifest"].get("format") != 4:
            raise GuardTransportError("GUARD_RESPONSE_INVALID")
        return value

    def archive_execute(self, nonce, digest):
        """Execute archive and require a successful format-four receipt with no deletions."""

        nonce = self._nonce(nonce)
        if not isinstance(digest, str) or not re.fullmatch("[a-f0-9]{64}", digest):
            raise GuardTransportError("GUARD_DIGEST_INVALID")
        value = self._request("POST", "sources/archive-execute/", {"nonce": nonce, "digest": digest})
        self._receipt(value, nonce, uncertain=True)
        if (
            value["digest"] != digest
            or value["status"] != "SUCCEEDED"
            or value["manifest"].get("format") != 4
            or value["deleted"]
        ):
            raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=True)
        return value

    @staticmethod
    def _receipt(value, nonce, *, uncertain=False):
        """Validate nonce, status, manifest and digest while preserving caller uncertainty."""

        if (
            value.get("nonce") != nonce
            or value.get("status") not in ("REVIEWED", "SUCCEEDED")
            or not isinstance(value.get("manifest"), dict)
            or not isinstance(value.get("deleted"), list)
            or not isinstance(value.get("digest"), str)
            or not re.fullmatch("[a-f0-9]{64}", value["digest"])
        ):
            raise GuardTransportError("GUARD_RESPONSE_INVALID", uncertain=uncertain)
