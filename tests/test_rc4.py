"""RC4 session and readiness regressions."""
from tests.test_directory_users import setup, sync, role, listing


def test_active_admin_uses_existing_session_after_fifteen_minutes():
    service, admin = setup()
    service.now += 901
    sync(service, admin)
    role(service, admin, 'operator')
    assert listing(service, admin)['users'][0]['role'] == 'operator'
