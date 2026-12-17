"""Reviewed bind roles for the two pinned Guard services. Never emit host paths."""
from collections import defaultdict
from pathlib import Path, PurePosixPath
import re
import stat


USAGE = '/opt/netbox-sync-guard/netbox_usage'
LOGS = '/var/log/netbox-usage'
CERTIFICATE = re.compile(r'/etc/netbox/ca/[A-Za-z0-9][A-Za-z0-9_.-]*\.crt')
GUARD = PurePosixPath('/opt/netbox-sync-guard')
CA_DIR = PurePosixPath('/etc/netbox/ca')


def _role(target):
    if target == USAGE:
        return 'usage'
    if target == LOGS:
        return 'logs'
    if CERTIFICATE.fullmatch(target):
        return 'ca'
    return None


def _overlap(a, b):
    return a == b or a in b.parents or b in a.parents


def _identity(role, source, root):
    path = Path(source)
    if (not path.is_absolute() or path.parent == path or root == path or path in root.parents
            or path.resolve(strict=True) != path):
        raise ValueError
    info = path.stat()
    key = (source, info.st_dev, info.st_ino)
    if role == 'ca':
        if not stat.S_ISREG(info.st_mode):
            raise ValueError
        return key + (info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    if not stat.S_ISDIR(info.st_mode):
        raise ValueError
    return key


def changed_roles(snapshot, root):
    """Repeat the filesystem checks without inspecting log contents."""
    for role, (_, identity) in snapshot.items():
        try:
            if _identity(role, identity[0], root) == identity:
                continue
        except (OSError, RuntimeError, ValueError):
            pass
        yield role


def _index(entries, field):
    result = defaultdict(list)
    for entry in entries:
        result[entry[field]].append(entry)
    return result


def _ordinary(target, mounts, volumes, root):
    path = PurePosixPath(target)
    if (not path.is_absolute() or path.as_posix() != target or '..' in path.parts
            or target.startswith('//') or any(_overlap(path, p) for p in (GUARD, PurePosixPath(LOGS), CA_DIR))):
        return 'protected_target'
    sources = [m['Source'] for m in mounts if m.get('Type') == 'bind']
    sources.extend(v['source'] for v in volumes if v.get('type') == 'bind')
    for source in map(Path, sources):
        if not source.is_absolute() or root not in source.resolve().parents:
            return 'outside_root'
    return None


def _inspect(service, container, model, root, errors):
    live = _index(container.get('Mounts', []), 'Destination')
    declared = _index(model.get('volumes', []), 'target')
    accepted = {}
    for target in sorted(live.keys() | declared.keys()):
        mounts, volumes = live[target], declared[target]
        role = _role(target)
        try:
            if not role:
                reason = _ordinary(target, mounts, volumes, root)
                if reason:
                    errors.append((service, 'other', reason))
                continue
            if role in accepted or len(mounts) != 1 or len(volumes) != 1:
                errors.append((service, role, 'count'))
                continue
            m, v = mounts[0], volumes[0]
            writable = role == 'logs'
            read_only = not writable
            source = m.get('Source')
            if m.get('Type') != 'bind' or v.get('type') != 'bind':
                errors.append((service, role, 'type'))
            elif m.get('RW') is not writable or v.get('read_only', False) is not read_only:
                errors.append((service, role, 'mode'))
            elif not isinstance(source, str) or source != v.get('source'):
                errors.append((service, role, 'source_mismatch'))
            else:
                accepted[role] = (target, _identity(role, source, root))
        except (KeyError, OSError, RuntimeError, TypeError, ValueError):
            errors.append((service, role or 'other', 'invalid_source'))

    # A writable alias must never defeat either read-only bind.
    if 'logs' in accepted:
        logs = Path(accepted['logs'][1][0])
        if 'usage' not in accepted:
            errors.append((service, 'logs', 'missing_usage'))
        for role in ('usage', 'ca'):
            if role in accepted and _overlap(logs, Path(accepted[role][1][0])):
                errors.append((service, 'logs', 'source_overlap'))
    return accepted


def inspect_mounts(services, containers, config, root):
    """Match both directions, including mounts absent from one running service."""
    errors = []
    remaining = []
    snapshots = []
    for service, container in zip(services, containers):
        model = config['services'][service]
        snapshot = _inspect(service, container, model, root, errors)
        snapshots.append(snapshot)
        targets = {value[0] for value in snapshot.values()}
        remaining.append({**container, 'Mounts': [
            m for m in container.get('Mounts', []) if m['Destination'] not in targets]})
    web, worker = snapshots
    for role in sorted(web.keys() | worker.keys()):
        if web.get(role) != worker.get(role):
            errors.append(('both', role, 'service_mismatch'))
    return web, remaining, errors
