"""The check that keeps tests/domain on a PostgreSQL server on this machine."""

from sqlalchemy.engine import URL

LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})

# libpq also reads connection keywords from the URL's query string (SQLAlchemy's
# psycopg2 dialect passes them on), and each of these can send the connection to
# another server whatever the URL's host says.
_ROUTING_KEYWORDS = frozenset({"host", "hostaddr", "service"})

# The same, from the environment.
ROUTING_ENVIRONMENT = ("PGHOST", "PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE")


def why_not_local(url: URL) -> str | None:
    """None when `url` can only reach PostgreSQL on this machine; otherwise the reason."""
    if url.get_backend_name() != "postgresql":
        return f"it is not PostgreSQL ({url.get_backend_name()!r})"
    if url.host not in LOCAL_HOSTS:
        return f"its host is {url.host!r}"
    routed = sorted(_ROUTING_KEYWORDS & {key.lower() for key in url.query})
    if routed:
        return f"its query string sets {', '.join(routed)}"
    return None
