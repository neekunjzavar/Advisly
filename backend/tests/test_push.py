"""Push notifications to the mobile app."""
import pytest

from app import push
from app.models import DeviceToken, OutboxMessage, Proposal, User

TOKEN = "ExponentPushToken[abcdefghijklmnop]"


@pytest.fixture()
def sent(monkeypatch):
    """Capture what would go to Expo, synchronously."""
    out: list[dict] = []
    monkeypatch.setattr(push, "send", lambda messages: out.extend(messages))
    monkeypatch.setattr(push.threading, "Thread",
                        lambda target, args, **kw: type("T", (), {"start": lambda self: target(*args)})())
    return out


def test_register_validates_and_moves_between_users(api, db, login):
    client_headers = login("client")
    assert api.post("/v1/me/devices", json={"token": "not-a-token"}, headers=client_headers).status_code == 422
    assert api.post("/v1/me/devices", json={"token": TOKEN, "platform": "ios"}, headers=client_headers).status_code == 201
    assert db.query(DeviceToken).count() == 1
    api.post("/v1/me/devices", json={"token": TOKEN, "platform": "ios"}, headers=login("adviser"))
    db.expire_all()
    device = db.query(DeviceToken).one()
    assert db.get(User, device.user_id).role == "adviser"


def test_adviser_approval_notifies_the_client_after_commit(api, db, login, sent):
    api.post("/v1/me/devices", json={"token": TOKEN, "platform": "android"}, headers=login("client"))
    priya = db.query(User).filter_by(email="priya@northstar.test").one()
    from app.advisory import make_leg
    from app.models import Instrument

    fund = db.query(Instrument).first()
    proposal = Proposal(firm_id=priya.firm_id, client_id=priya.client_id, kind="rebalance", status="proposed",
                        summary="Bring equity back to target", legs=[make_leg(db, fund.id, "buy", 10_000, "")], analysis={})
    db.add(proposal)
    db.commit()
    r = api.post(f"/v1/proposals/{proposal.id}/approve", headers=login("adviser"))
    assert r.status_code == 200, r.text
    # The notice says that there is advice, never what it is: lock screens are public.
    assert len(sent) == 1 and sent[0]["to"] == TOKEN and sent[0]["title"] == "New advice from your adviser"
    assert "equity" not in sent[0]["body"].lower()
    assert sent[0]["data"]["proposal_id"] == proposal.id
    assert db.query(OutboxMessage).filter_by(channel="push").count() == 1


def test_nothing_is_sent_when_the_change_rolls_back(db, sent):
    priya = db.query(User).filter_by(email="priya@northstar.test").one()
    db.add(DeviceToken(user_id=priya.id, token=TOKEN))
    db.commit()
    push.notify_users(db, [priya.id], "Title", "Body")
    db.rollback()
    assert sent == []


def test_remove_device(api, db, login):
    headers = login("client")
    api.post("/v1/me/devices", json={"token": TOKEN}, headers=headers)
    assert api.delete(f"/v1/me/devices/{TOKEN}", headers=headers).status_code == 200
    assert db.query(DeviceToken).count() == 0
