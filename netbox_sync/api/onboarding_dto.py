"""Strict onboarding transport inputs; secrets are excluded from repr and serialization."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, SecretStr, field_validator, model_validator

from ..application.onboarding import PendingCredentials, RegistrationCommand
from ..application.sources import SourceReadError, source_view
from .dto import PublicModel
from .egress import validate_host


class RegistrationResume(PublicModel):
    """Identify the exact source registration to continue."""

    source_instance: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{1,62}$")
    registration_id: UUID


class ConnectionRequest(PublicModel):
    """Credentials are accepted only in JSON bodies, never URL parameters."""

    admin_mode: Literal["local", "domain"] | None = None
    rotate_source: str | None = Field(default=None, max_length=63)
    realm: str = Field(default="", max_length=128)
    registration_resume: RegistrationResume | None = None
    recovery_source: str | None = Field(default=None, pattern=r"^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$")
    preview: bool = Field(default=False, strict=True)
    source_type: Literal["proxmox", "esxi"]
    address: str = Field(min_length=1, max_length=253)
    verify_ssl: bool = Field(default=True, strict=True)
    port: int | None = Field(default=None, strict=True, ge=1, le=65535)
    username: Annotated[SecretStr, Field(exclude=True, repr=False)]
    token_id: Annotated[SecretStr | None, Field(exclude=True, repr=False)] = None
    secret: Annotated[SecretStr, Field(exclude=True, repr=False)]

    @field_validator("address")
    @classmethod
    def endpoint(cls, value):
        """Validate the destination without rewriting the submitted address."""

        validate_host(value)
        return value

    @model_validator(mode="after")
    def credentials_valid(self):
        """Enforce provider-specific credential fields and exclusive resume/recovery modes."""

        if self.registration_resume and self.recovery_source:
            raise ValueError("Registration continuation cannot restore a removed source")
        values = [self.username.get_secret_value(), self.secret.get_secret_value()]
        if self.rotate_source is not None and not self.admin_mode:
            raise ValueError("Administrator login required")
        if self.admin_mode:
            from ..hypervisor_account import login

            if self.token_id or not self.verify_ssl or self.registration_resume or not self.preview:
                raise ValueError("Invalid managed onboarding")
            login(self.source_type, self.admin_mode, values[0], self.realm)
        elif self.source_type == "proxmox":
            if self.token_id is None:
                raise ValueError("Token name required")
            values.append(self.token_id.get_secret_value())
            if "!" in values[-1]:
                raise ValueError("Use the token name without user prefix")
        elif self.token_id is not None:
            raise ValueError("Token name is not used for ESXi")
        if any(
            not value.strip() or value != value.strip() or len(value.encode()) > 4096 or "\x00" in value
            for value in values
        ):
            raise ValueError("Credential field invalid")
        return self

    def credentials(self):
        """Create ephemeral internal values, never a public response."""
        from ..hypervisor_account import login

        username = self.username.get_secret_value()
        if self.admin_mode:
            username = login(self.source_type, self.admin_mode, username, self.realm)
        return PendingCredentials(
            self.source_type,
            self.address,
            self.verify_ssl,
            username,
            self.token_id.get_secret_value() if self.token_id else "",
            self.secret.get_secret_value(),
            port=self.port,
        )


class ConnectionResult(PublicModel):
    """One-time registration capability; no credential echo."""

    status: Literal["success"] = "success"
    message: str = "Connection and authentication succeeded"
    onboarding_token: str = Field(repr=False)
    expires_in_seconds: int = 600
    preview: dict | None = None
    suggested_source_instance: str | None = None


class CancellationRequest(PublicModel):
    """Opaque token to revoke, never echoed or logged."""

    onboarding_token: str = Field(min_length=20, max_length=128, repr=False, exclude=True)


class CancellationResult(PublicModel):
    """Idempotent acknowledgement without revealing token existence."""

    status: Literal["cancelled"] = "cancelled"


class RegistrationRequest(PublicModel):
    """Immutable metadata plus an opaque, single-use onboarding capability."""

    onboarding_token: str = Field(min_length=20, max_length=128, repr=False, exclude=True)
    source_type: Literal["proxmox", "esxi"]
    source_instance: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{1,62}$")
    name: str
    address: str
    verify_ssl: bool = Field(strict=True)
    port: int | None = Field(default=None, strict=True, ge=1, le=65535)
    sync_interval_seconds: int = Field(strict=True, gt=0, le=2147483647)
    site_slug: str
    cluster_name: str
    platform_slug: str
    device_role_slug: str
    device_type_slug: str
    cluster_type_slug: str
    references: dict[str, dict] = Field(default_factory=dict, max_length=5)
    host_types: dict[str, dict] = Field(default_factory=dict, max_length=16)
    create_cluster: bool = Field(default=False, strict=True)
    automatic_placement: bool = Field(default=False, strict=True)
    retained_digest: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    registration_id: UUID | None = None
    confirm_sync_disabled: Literal[True]

    @field_validator("confirm_sync_disabled", mode="before")
    @classmethod
    def explicit_confirmation(cls, value):
        """Require literal boolean confirmation rather than coercible truthy input."""

        if value is not True:
            raise ValueError("Explicit boolean confirmation required")
        return value

    @model_validator(mode="after")
    def public_fields(self):
        """Validate source metadata and bind cluster creation to the confirmed registration."""

        if self.retained_digest and (
            self.source_type != "esxi"
            or not self.automatic_placement
            or self.create_cluster
            or not self.registration_id
            or not self.references.get("cluster")
        ):
            raise ValueError("Invalid retained inventory request")
        if self.create_cluster and (
            not self.registration_id
            or self.cluster_name != self.name
            or len(self.name) > 100
            or "cluster" in self.references
        ):
            raise ValueError("Cluster creation must match the source name and confirmed registration")
        try:
            source_view(
                {
                    "source_instance": self.source_instance,
                    "source_type": self.source_type,
                    "name": self.name,
                    "address": self.address,
                    "enabled": True,
                    "sync_enabled": False,
                    "verify_ssl": self.verify_ssl,
                    "sync_interval_seconds": self.sync_interval_seconds,
                    "site_slug": self.site_slug,
                    "cluster_name": self.cluster_name,
                    "platform_slug": self.platform_slug,
                    "device_role_slug": self.device_role_slug,
                    "device_type_slug": self.device_type_slug,
                    "cluster_type_slug": self.cluster_type_slug,
                    "legacy_identity_owner": False,
                }
            )
        except SourceReadError:
            raise ValueError("Invalid source metadata") from None
        return self

    def durable_request(self):
        """Only the digest leaves this boundary; credentials are excluded by DTO."""
        from ..source_config import source_port

        value = self.model_dump(mode="json", exclude={"onboarding_token"})
        if self.retained_digest is None:
            value.pop("retained_digest", None)
        value["address"] = value["address"].lower().rstrip(".")
        value["port"] = source_port(self.source_type, self.port)
        # Pydantic validates this descriptor into the declared field type.
        # pylint: disable-next=no-member
        value["references"] = {k: {"id": v.get("id")} for k, v in self.references.items()}
        # Pydantic validates this descriptor into the declared field type.
        # pylint: disable-next=no-member
        value["host_types"] = {k: {"id": v.get("id")} for k, v in self.host_types.items()}
        return value

    def intent_fingerprint(self):
        """Hash the canonical durable registration request without onboarding credentials."""

        import hashlib, json

        return hashlib.sha256(
            json.dumps(self.durable_request(), sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest()

    def command(self):
        """Translate explicitly to application command, retaining no transport dependency."""
        return RegistrationCommand(
            onboarding_token=self.onboarding_token,
            source_type=self.source_type,
            source_instance=self.source_instance,
            name=self.name,
            address=self.address,
            verify_ssl=self.verify_ssl,
            port=self.port,
            sync_interval_seconds=self.sync_interval_seconds,
            site_slug=self.site_slug,
            cluster_name=self.cluster_name,
            platform_slug=self.platform_slug,
            device_role_slug=self.device_role_slug,
            device_type_slug=self.device_type_slug,
            cluster_type_slug=self.cluster_type_slug,
            confirm_sync_disabled=self.confirm_sync_disabled,
        )


class PlacementReviewRequest(PublicModel):
    """Read-only placement revalidation before registration confirmation."""

    onboarding_token: str = Field(min_length=20, max_length=128, repr=False, exclude=True)
    references: dict[str, dict] = Field(max_length=5)
    host_types: dict[str, dict] = Field(max_length=16)
    create_cluster: bool = Field(default=False, strict=True)


class DestinationRequest(PublicModel):
    """Provider destination used for an egress-policy check without credentials."""

    source_type: Literal["proxmox", "esxi"]
    address: str = Field(min_length=1, max_length=253)
    port: int | None = Field(default=None, strict=True, ge=1, le=65535)

    @field_validator("address")
    @classmethod
    def endpoint(cls, value):
        """Return the canonical host accepted by the destination validator."""

        return validate_host(value)


class RegistrationStatusRequest(PublicModel):
    """Identify a source registration whose durable progress is requested."""

    source_instance: str = Field(pattern=r"^[a-z0-9][a-z0-9._-]{1,62}$")
    registration_id: UUID


class PlacementResolutionRequest(PublicModel):
    """Request bounded placement resolution using an opaque onboarding capability."""

    prepare: bool = False
    target: str | None = Field(default=None, pattern=r"^[a-z0-9][a-z0-9_-]{1,62}$")
    onboarding_token: str = Field(min_length=20, max_length=128, repr=False, exclude=True)
    host_types: dict[str, dict] = Field(default_factory=dict, max_length=16)
    name: str = Field(max_length=100)
    site_id: int | None = Field(default=None, strict=True, gt=0)
