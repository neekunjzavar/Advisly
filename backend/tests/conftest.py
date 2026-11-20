import os

os.environ.setdefault("TEST_DATABASE_URL", "sqlite:///:memory:")
os.environ.update(ENV="test", DATABASE_URL=os.environ["TEST_DATABASE_URL"], LLM_PROVIDER="offline", ROUTER_URL="", DEMO_ACCESS_CODE="",
                  ANTHROPIC_API_KEY="", VLLM_BASE_URL="", WEB_DIST="__none__", TEMPORAL_ADDRESS="")

import pytest
from fastapi.testclient import TestClient

from app.api.accounts import DEMO_ROLES
from app.config import get_settings
from app.db import SessionLocal, init_db, reset_schema
from app.main import app
from app.seed import seed


@pytest.fixture()
def db():
    reset_schema()
    init_db()
    session = SessionLocal()
    seed(session)
    yield session
    session.close()


@pytest.fixture()
def api(db):
    with TestClient(app, raise_server_exceptions=True) as client:
        yield client


@pytest.fixture()
def login(api):
    def _login(role: str) -> dict:
        r = api.post("/v1/auth/login", json={"email": DEMO_ROLES[role], "password": get_settings().demo_password})
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['token']}"}
    return _login


@pytest.fixture()
def settings():
    return get_settings()


@pytest.fixture()
def serve(db):
    """Make an adviser the client's adviser, as if the client had accepted the request."""
    from sqlalchemy import select

    from app.models import AdvisoryAssignment, Client, User, utcnow

    def _serve(name: str, email: str = "adviser@northstar.test") -> Client:
        client = db.scalar(select(Client).where(Client.name == name))
        adviser = db.scalar(select(User).where(User.email == email))
        db.add(AdvisoryAssignment(firm_id=client.firm_id, client_id=client.id, adviser_id=adviser.id, status="active",
                                  responded_at=utcnow()))
        client.adviser_id = adviser.id
        db.commit()
        return client
    return _serve
