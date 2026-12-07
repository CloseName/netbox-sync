"""Fixed roadmap roles. No client role assertion is authoritative."""

READ = frozenset({"source.read", "run.read", "diagnostics.read"})
OPERATE = READ | {"source.note", "source.plan", "source.apply", "source.probe", "source.register", "source.schedule"}
ADMIN = OPERATE | {
    "catalog.create",
    "policy.read",
    "policy.write",
    "source.probe",
    "source.register",
    "source.configure",
    "source.schedule",
    "source.remove",
    "bootstrap.manage",
    "identity.manage",
}
ROLES = {"viewer": READ, "operator": OPERATE, "admin": ADMIN}


def permissions(role):
    """Return the immutable permission set, defaulting unknown roles to no permissions."""

    return ROLES.get(role, frozenset())


def matrix():
    """Project all role permissions as sorted lists."""

    return {role: sorted(values) for role, values in ROLES.items()}
