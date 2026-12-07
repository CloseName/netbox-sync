"""Bounded, no-retry lifecycle worker client; no filesystem capability in Web."""

import json
import socket
from .operation_dto import LifecycleDTO


class LifecycleRequestError(RuntimeError):
    """Worker lifecycle refusal or bounded transport failure exposed to the API."""

    def __init__(self, code):
        """Retain the worker error code without including transport or credential details."""

        self.code = code
        super().__init__(code)


class LifecycleClient:
    """No-retry lifecycle RPC adapter with bounded response sizes and operation timeouts."""

    def __init__(self, path):
        """Bind the local lifecycle worker socket path."""

        self.path = path

    def operation_evidence(self):
        """Read ordered evidence pages within a shared deadline and reject repeated cursors."""

        from ..local_control import request
        from datetime import datetime
        import time

        deadline = time.monotonic() + 5
        plans, uncertain, after = {}, set(), ""
        for _ in range(200):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise LifecycleRequestError("LIFECYCLE_UNAVAILABLE")
            value = request(self.path, {"action": "source_evidence", "after": after}, timeout=remaining)["result"]
            for row in value["sources"]:
                source = row["source_instance"]
                if source <= after or source in plans:
                    raise ValueError("Invalid evidence page")
                plans[source] = {
                    "status": row["plan_status"],
                    "apply_allowed": False if row["plan_blocked"] else None,
                    "finished_at": datetime.fromisoformat(row["plan_checked_at"]) if row["plan_checked_at"] else None,
                }
                if row["outcome_unconfirmed"]:
                    uncertain.add(source)
            if value["next"] is None:
                return plans, uncertain
            if value["next"] <= after:
                raise ValueError("Invalid evidence cursor")
            after = value["next"]
        raise LifecycleRequestError("LIFECYCLE_UNAVAILABLE")

    def generations(self):
        """Read source generations through the bounded local-control transport."""

        from ..local_control import request, ControlError

        try:
            return request(
                self.path,
                {"action": "source_generations", "source_instance": "lifecycle"},
                timeout=15,
                response_limit=2 * 1024 * 1024,
            )["result"]
        except ControlError as exc:
            raise LifecycleRequestError(exc.code) from None

    def removal(self, action, source, **payload):
        """Allow only removal request/status verbs and verify the returned source identity."""

        from ..local_control import request, ControlError

        if action not in {"request", "status"}:
            raise LifecycleRequestError("REQUEST_INVALID")
        try:
            value = request(
                self.path, {"action": "removal_" + action, "source_instance": source, **payload}, timeout=15
            )["result"]
            if value.get("source_instance") != source:
                raise ValueError()
            return value
        except ControlError as exc:
            raise LifecycleRequestError(exc.code) from None
        except Exception:
            raise LifecycleRequestError("RETIREMENT_UNAVAILABLE") from None

    def retirement(self, action, source, **payload):
        """Call an allowlisted retirement verb and verify the result belongs to the source."""

        from ..local_control import request, ControlError

        if action not in {"context", "archive_check", "review", "archive_review", "execute", "resume", "status"}:
            raise LifecycleRequestError("REQUEST_INVALID")
        try:
            value = request(
                self.path,
                {"action": "retirement_" + action, "source_instance": source, **payload},
                timeout=170,
                response_limit=2 * 1024 * 1024,
            )["result"]
            if value.get("source_instance") != source:
                raise ValueError()
            return value
        except ControlError as exc:
            raise LifecycleRequestError(exc.code) from None
        except Exception:
            raise LifecycleRequestError("RETIREMENT_UNAVAILABLE") from None

    def reconciliation(self, action, source, **payload):
        """Forward review or confirmation for an uncertain run without automatic retries."""

        from ..local_control import request, ControlError

        if action not in {"review", "confirm"}:
            raise LifecycleRequestError("REQUEST_INVALID")
        try:
            return request(
                self.path,
                {"action": "run_reconciliation_" + action, "source_instance": source, **payload},
                timeout=95,
                response_limit=2 * 1024 * 1024,
            )["result"]
        except ControlError as exc:
            raise LifecycleRequestError(exc.code) from None
        except Exception:
            raise LifecycleRequestError("LIFECYCLE_UNAVAILABLE") from None

    def legacy(self, action, source, **payload):
        """Forward an allowlisted legacy-admission operation with a bounded timeout."""

        from ..local_control import request, ControlError

        if action not in {"describe", "confirm", "status"}:
            raise LifecycleRequestError("REQUEST_INVALID")
        try:
            return request(self.path, {"action": "legacy_" + action, "source_instance": source, **payload}, timeout=20)[
                "result"
            ]
        except ControlError as exc:
            raise LifecycleRequestError(exc.code) from None
        except Exception:
            raise LifecycleRequestError("LIFECYCLE_UNAVAILABLE") from None

    def identity(self, action, source, **payload):
        """Request source identity description or confirmation through the worker."""

        from ..local_control import request, ControlError

        if action not in {"describe", "confirm"}:
            raise LifecycleRequestError("REQUEST_INVALID")
        try:
            return request(
                self.path, {"action": "identity_" + action, "source_instance": source, **payload}, timeout=15
            )["result"]
        except ControlError as exc:
            raise LifecycleRequestError(exc.code) from None
        except Exception:
            raise LifecycleRequestError("LIFECYCLE_UNAVAILABLE") from None

    def recovery(self, action, source, **payload):
        """Forward an allowlisted recovery step with a bounded response and no retry."""

        from ..local_control import request, ControlError

        if action not in {
            "inventory",
            "records",
            "retired_evidence",
            "describe",
            "prepare",
            "credentials",
            "complete",
            "abandon",
            "status",
        }:
            raise LifecycleRequestError("REQUEST_INVALID")
        try:
            return request(
                self.path,
                {"action": "recovery_" + action, "source_instance": source, **payload},
                timeout=100,
                response_limit=2 * 1024 * 1024,
            )["result"]
        except ControlError as exc:
            raise LifecycleRequestError(exc.code) from None
        except Exception:
            raise LifecycleRequestError("LIFECYCLE_UNAVAILABLE") from None

    def placement(self, source):
        """Validate source identity and every bounded host projection returned for placement."""

        from ..local_control import request, ControlError
        from .dto import DiscoveryHostDTO

        try:
            value = request(self.path, {"action": "read_placement", "source_instance": source}, timeout=15)["result"]
            if value["source_instance"] != source or not 1 <= len(value["preview"]["hosts"]) <= 16:
                raise ValueError()
            for host in value["preview"]["hosts"]:
                DiscoveryHostDTO.model_validate(host)
            return value
        except ControlError as exc:
            raise LifecycleRequestError(exc.code) from None
        except Exception:
            raise LifecycleRequestError("LIFECYCLE_UNAVAILABLE") from None

    def request(self, source, payload=None, action=None):
        """Exchange one bounded lifecycle message and validate the response source and schema."""

        request = {
            "action": action or ("source_lifecycle" if payload is None else "remove_source"),
            "source_instance": source,
            **(payload or {}),
        }
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as connection:
                connection.settimeout(15)
                connection.connect(self.path)
                connection.sendall(json.dumps(request).encode() + b"\n")
                raw = b""
                while not raw.endswith(b"\n") and len(raw) < 32768:
                    part = connection.recv(32768 - len(raw))
                    if not part:
                        break
                    raw += part
            response = json.loads(raw)
            if response.get("ok") is not True:
                raise LifecycleRequestError(response.get("error", "LIFECYCLE_UNAVAILABLE"))
            result = LifecycleDTO.model_validate(response["result"])
            if result.source_instance != source:
                raise ValueError()
            return result
        except LifecycleRequestError:
            raise
        except Exception:
            raise LifecycleRequestError("LIFECYCLE_UNAVAILABLE") from None
