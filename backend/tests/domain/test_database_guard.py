"""The harness refuses any test database that could be a server other than one on this machine."""

import pytest
from database_guard import why_not_local
from sqlalchemy.engine import make_url


@pytest.mark.parametrize("url", [
    "postgresql://test:test@127.0.0.1:54345/test",
    "postgresql+psycopg2://test@localhost/test",
    "postgresql://test@[::1]:5432/test",
    "postgresql://test@127.0.0.1/test?connect_timeout=5",
])
def test_a_server_on_this_machine_is_accepted(url):
    assert why_not_local(make_url(url)) is None


@pytest.mark.parametrize("url, reason", [
    ("sqlite:///test.db", "not PostgreSQL"),
    ("postgresql://test@db.example.com/test", "host is 'db.example.com'"),
    ("postgresql://test@/test", "host is None"),
    ("postgresql://test@127.0.0.1/test?host=db.example.com", "sets host"),
    ("postgresql://test@127.0.0.1/test?hostaddr=192.0.2.1", "sets hostaddr"),
    ("postgresql://test@localhost/test?service=production", "sets service"),
    ("postgresql://test@localhost/test?HOST=db.example.com", "sets host"),
])
def test_anything_that_could_reach_another_server_is_refused(url, reason):
    assert reason in why_not_local(make_url(url))
