"""Engine, session and the database-level protections that must exist on every install."""
import logging
from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

from .config import get_settings

log = logging.getLogger(__name__)


class Base(DeclarativeBase):
    pass


def _normalise(url: str) -> str:
    # Render hands out postgres:// URLs; SQLAlchemy needs an explicit driver.
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


def _make_engine(url: str) -> Engine:
    url = _normalise(url)
    if url.startswith("sqlite"):
        kwargs: dict = {"connect_args": {"check_same_thread": False, "timeout": 30}}
        if ":memory:" in url:
            kwargs["poolclass"] = StaticPool
        engine = create_engine(url, **kwargs)

        @event.listens_for(engine, "connect")
        def _pragmas(conn, _):  # noqa: ANN001
            cur = conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")
            if ":memory:" not in url:
                cur.execute("PRAGMA journal_mode=WAL")
            cur.close()

        return engine
    return create_engine(url, pool_pre_ping=True, pool_size=5, max_overflow=5)


engine = _make_engine(get_settings().database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


@contextmanager
def session_scope() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


SQLITE_LEDGER_GUARDS = [
    """CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_events
       BEGIN SELECT RAISE(ABORT, 'audit ledger is append-only'); END""",
    """CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_events
       BEGIN SELECT RAISE(ABORT, 'audit ledger is append-only'); END""",
]

POSTGRES_LEDGER_GUARD = """
CREATE OR REPLACE FUNCTION audit_append_only() RETURNS trigger AS $$
BEGIN RAISE EXCEPTION 'audit ledger is append-only'; END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS audit_no_mutate ON audit_events;
CREATE TRIGGER audit_no_mutate BEFORE UPDATE OR DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION audit_append_only();
"""


def init_db(bind: Engine | None = None) -> None:
    from . import models  # noqa: F401  (registers tables)

    bind = bind or engine
    Base.metadata.create_all(bind)
    with bind.begin() as conn:
        if bind.dialect.name == "sqlite":
            for stmt in SQLITE_LEDGER_GUARDS:
                conn.execute(text(stmt))
        else:
            conn.exec_driver_sql(POSTGRES_LEDGER_GUARD)
    _add_missing_columns(bind)
    if bind.dialect.name == "postgresql":
        _enable_timescale(bind)
        _enable_pgvector(bind)


# Columns added after a table first shipped: (table, column, SQL type and default).
ADDED_COLUMNS = [("clients", "annual_income", "FLOAT NOT NULL DEFAULT 0"),
                 ("clients", "demo", "BOOLEAN NOT NULL DEFAULT FALSE"),
                 ("clients", "gender", "VARCHAR(1) NOT NULL DEFAULT ''"),
                 ("clients", "address", "VARCHAR(300) NOT NULL DEFAULT ''"),
                 ("proposals", "origin", "VARCHAR(10) NOT NULL DEFAULT 'system'"),
                 ("proposals", "created_by", "VARCHAR(32)"),
                 ("proposals", "rationale", "TEXT NOT NULL DEFAULT ''"),
                 ("proposals", "risks", "TEXT NOT NULL DEFAULT ''"),
                 ("proposals", "assumptions", "TEXT NOT NULL DEFAULT ''"),
                 ("proposals", "version", "INTEGER NOT NULL DEFAULT 0"),
                 ("proposals", "published_at", "TIMESTAMP"),
                 ("proposals", "client_response", "VARCHAR(12) NOT NULL DEFAULT ''"),
                 ("instruments", "exchange_symbol", "VARCHAR(20) NOT NULL DEFAULT ''"),
                 ("instruments", "amfi_code", "VARCHAR(12) NOT NULL DEFAULT ''"),
                 ("instruments", "price_source", "VARCHAR(12) NOT NULL DEFAULT 'simulated'"),
                 ("instruments", "price_at", "TIMESTAMP"),
                 ("lots", "source", "VARCHAR(12) NOT NULL DEFAULT 'manual'"),
                 ("lots", "active", "BOOLEAN NOT NULL DEFAULT TRUE")]


def _add_missing_columns(bind: Engine) -> None:
    """create_all never alters an existing table, so add later columns to databases created before them."""
    from sqlalchemy import inspect

    inspector = inspect(bind)
    with bind.begin() as conn:
        for table, column, ddl in ADDED_COLUMNS:
            if table in inspector.get_table_names() and column not in {c["name"] for c in inspector.get_columns(table)}:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))


def _enable_pgvector(bind: Engine) -> None:
    """Add a pgvector column for memory search where the extension exists."""
    try:
        with bind.begin() as conn:
            if not conn.execute(text("SELECT 1 FROM pg_available_extensions WHERE name='vector'")).first():
                return
            conn.execute(text("CREATE EXTENSION IF NOT EXISTS vector"))
            conn.execute(text("ALTER TABLE memory_vectors ADD COLUMN IF NOT EXISTS vec vector"))
    except Exception as exc:  # search falls back to in-process cosine similarity
        log.warning("pgvector not enabled: %s", exc)


def pgvector_ready(bind: Engine | None = None) -> bool:
    bind = bind or engine
    if bind.dialect.name != "postgresql":
        return False
    with bind.connect() as conn:
        return conn.execute(text(
            "SELECT 1 FROM information_schema.columns WHERE table_name='memory_vectors' AND column_name='vec'")).first() is not None


def reset_schema(bind: Engine | None = None) -> None:
    """Drop everything. Local development and tests only: this removes the audit ledger too."""
    bind = bind or engine
    if bind.dialect.name == "sqlite":
        with bind.connect() as conn:
            conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
            conn.exec_driver_sql("DROP TRIGGER IF EXISTS audit_no_update")
            conn.exec_driver_sql("DROP TRIGGER IF EXISTS audit_no_delete")
            Base.metadata.drop_all(conn)
            conn.commit()
            conn.exec_driver_sql("PRAGMA foreign_keys=ON")
    else:
        Base.metadata.drop_all(bind)


def _enable_timescale(bind: Engine) -> None:
    """Upgrade price storage to a hypertable where TimescaleDB is available."""
    try:
        with bind.begin() as conn:
            available = conn.execute(
                text("SELECT 1 FROM pg_available_extensions WHERE name='timescaledb'")
            ).first()
            if not available:
                return
            conn.execute(text("CREATE EXTENSION IF NOT EXISTS timescaledb"))
            for table in ("price_ticks", "market_ticks"):
                conn.execute(
                    text(f"SELECT create_hypertable('{table}','ts',if_not_exists=>TRUE,migrate_data=>TRUE)")
                )
            # Intraday ticks are only needed for a week; daily closes stay in price_ticks.
            conn.execute(text("SELECT add_retention_policy('market_ticks', INTERVAL '7 days', if_not_exists=>TRUE)"))
    except Exception as exc:  # the app works without it, so this must not stop startup
        log.warning("TimescaleDB not enabled: %s", exc)
