"""pfSense access setup: password is forwarded once, never persisted by the API."""

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field, SecretStr
from ..local_control import request as control, ControlError
from .auth import COOKIE
from fastapi.responses import JSONResponse


class Connect(BaseModel):
    """Policy-bound pfSense connection and collection schedule with a protected password."""

    model_config = ConfigDict(extra="forbid")
    address: str = Field(min_length=1, max_length=253)
    port: int = Field(default=443, ge=1, le=65535)
    replace_address_from: str | None = Field(default=None, min_length=1, max_length=253)
    verify_tls: bool = True
    sync_enabled: bool = True
    interval_minutes: int = Field(default=60, ge=5, le=10080)
    username: str = Field(min_length=1, max_length=128)
    password: SecretStr = Field(min_length=1, max_length=1024)
    policy_revision: int = Field(ge=0)


class Collect(BaseModel):
    """Policy revision authorizing a pfSense collection request."""

    model_config = ConfigDict(extra="forbid")
    policy_revision: int = Field(ge=0)


class Schedule(Collect):
    """Policy-bound pfSense schedule update."""

    sync_enabled: bool
    interval_minutes: int = Field(default=60, ge=5, le=10080)


def routes(settings):
    """Build pfSense status, connection, collection and schedule control routes."""

    router = APIRouter(prefix="/api/v1/pfsense")

    def call(vm_id, action, request, data=None):
        if not 0 < vm_id <= 2147483647:
            return JSONResponse({"error": "INVALID_VM"}, status_code=400)
        try:
            result = control(
                settings.bootstrap_socket,
                {
                    "action": "pfsense",
                    "operation": action,
                    "vm_id": vm_id,
                    "session": request.cookies.get(COOKIE),
                    "data": data or {},
                },
                timeout=125,
            )["result"]
        except ControlError as error:
            code = (
                error.code
                if error.code
                in {"SOURCE_APPLY_ACTIVE", "AUTH_DENIED", "AUTH_REQUIRED", "POLICY_CONFLICT", "BOOTSTRAP_NOT_READY"}
                else "OUTCOME_UNKNOWN"
            )
            return JSONResponse({"error": code}, status_code=503)
        return JSONResponse(result, status_code=409 if result.get("error") else 200)

    @router.get("/{vm_id}/status")
    def status(vm_id: int, request: Request):
        return call(vm_id, "status", request)

    @router.post("/{vm_id}/connect")
    def connect(vm_id: int, payload: Connect, request: Request):
        data = payload.model_dump()
        data["password"] = payload.password.get_secret_value()
        return call(vm_id, "connect", request, data)

    @router.post("/{vm_id}/collect")
    def collect(vm_id: int, payload: Collect, request: Request):
        return call(vm_id, "collect", request, payload.model_dump())

    @router.post("/{vm_id}/schedule")
    def schedule(vm_id: int, payload: Schedule, request: Request):
        return call(vm_id, "schedule", request, payload.model_dump())

    return router


def with_status(page, socket, request):
    """Join authorized summaries to the discovered page without per-row RPCs."""
    items = page["items"]
    if not items:
        return page
    try:
        states = control(
            socket,
            {
                "action": "pfsense",
                "operation": "statuses",
                "ids": [row["id"] for row in items],
                "session": request.cookies.get(COOKIE),
            },
            response_limit=131072,
        )["result"]
    except ControlError:
        states = {}
    for row in items:
        row["connection"] = states.get(str(row["id"]), {"status": "UNAVAILABLE"})
    return page
