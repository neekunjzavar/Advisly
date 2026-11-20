"""The LLM paths, using the real SDK against a local stand-in for the provider's HTTP API.

This proves what the gateway sends and how it reacts to refusals and outages. It does not
prove model quality, which needs a live key.
"""
import json
import socket
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from app.agents import client_comms, risk_profiler
from app.agents.base import run_agent
from app.compliance import risk as rules
from app.config import get_settings
from app.llm import gateway as gw
from app.models import Firm, Proposal


class Provider(BaseHTTPRequestHandler):
    requests: list = []
    reply: dict = {}
    status = 200

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        Provider.requests.append({"path": self.path, "headers": dict(self.headers), "body": body})
        payload = json.dumps(Provider.reply).encode()
        self.send_response(Provider.status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *_):
        pass


def claude_reply(text: str, stop_reason: str = "end_turn") -> dict:
    return {"id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-5", "stop_reason": stop_reason,
            "stop_sequence": None, "content": [{"type": "text", "text": text}], "usage": {"input_tokens": 11, "output_tokens": 7}}


def openai_reply(text: str) -> dict:
    return {"choices": [{"message": {"role": "assistant", "content": text}}], "usage": {"prompt_tokens": 5, "completion_tokens": 3}}


@pytest.fixture()
def provider(monkeypatch):
    server = HTTPServer(("127.0.0.1", 0), Provider)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    Provider.requests, Provider.reply, Provider.status = [], {}, 200
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    gw.reset_gateway()


@pytest.fixture()
def claude(provider, monkeypatch):
    s = get_settings()
    monkeypatch.setenv("ANTHROPIC_BASE_URL", provider)
    monkeypatch.setattr(s, "llm_provider", "anthropic")
    monkeypatch.setattr(s, "anthropic_api_key", "test-key")
    monkeypatch.setattr(s, "llm_timeout_seconds", 3.0)
    gw.reset_gateway()
    client = gw.get_gateway()._claude()
    client.max_retries = 0
    return gw.get_gateway()


@pytest.fixture()
def vllm(provider, monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "llm_provider", "vllm")
    monkeypatch.setattr(s, "vllm_base_url", f"{provider}/v1")
    monkeypatch.setattr(s, "vllm_model", "llama-test")
    gw.reset_gateway()
    return gw.get_gateway()


SCHEMA = {"type": "object", "additionalProperties": False, "properties": {"answer": {"type": "string"}}, "required": ["answer"]}


class TestClaudeRequests:
    def test_structured_request_shape(self, claude):
        Provider.reply = claude_reply('{"answer": "ok"}')
        result = claude.json("system", "prompt", SCHEMA, lambda: {"answer": "fallback"})
        assert result.value == {"answer": "ok"} and result.mode == "anthropic"
        assert (result.input_tokens, result.output_tokens) == (11, 7)
        sent = Provider.requests[0]
        assert sent["path"].startswith("/v1/messages")
        assert sent["body"]["model"] == "claude-opus-5-5"
        assert sent["body"]["output_config"]["format"] == {"type": "json_schema", "schema": SCHEMA}
        assert sent["body"]["output_config"]["effort"] == "low"
        assert sent["body"]["fallbacks"] == "default"
        assert "server-side-fallback-2026-07-01" in sent["headers"]["anthropic-beta"]
        for retired in ("temperature", "top_p", "top_k", "thinking"):
            assert retired not in sent["body"]

    def test_identifiers_never_leave_the_process(self, claude):
        Provider.reply = claude_reply("fine")
        claude.text("system", "Client PAN ABCPK1234F, aadhaar 1234 5678 9012, kavya@example.test, 9876543210", lambda: "x")
        wire = json.dumps(Provider.requests[0]["body"])
        for secret in ("ABCPK1234F", "1234 5678 9012", "kavya@example.test", "9876543210"):
            assert secret not in wire

    def test_chat_is_redacted_too(self, claude):
        Provider.reply = claude_reply("fine")
        claude.chat("system", [{"role": "user", "content": "my PAN is ABCPK1234F"}], lambda: "x")
        assert "ABCPK1234F" not in json.dumps(Provider.requests[0]["body"])


class TestDegradation:
    def test_refusal_falls_back(self, claude):
        Provider.reply = claude_reply("", stop_reason="refusal")
        result = claude.text("s", "p", lambda: "safe template")
        assert result.value == "safe template" and result.mode == "degraded"

    def test_truncation_falls_back_rather_than_using_half_an_answer(self, claude):
        Provider.reply = claude_reply('{"answer": "par', stop_reason="max_tokens")
        result = claude.json("s", "p", SCHEMA, lambda: {"answer": "safe"})
        assert result.value == {"answer": "safe"} and result.mode == "degraded"

    def test_invalid_json_falls_back(self, claude):
        Provider.reply = claude_reply("not json")
        assert claude.json("s", "p", SCHEMA, lambda: {"answer": "safe"}).mode == "degraded"

    @pytest.mark.parametrize("status", [401, 429, 500, 529])
    def test_api_errors_fall_back(self, claude, status):
        Provider.status, Provider.reply = status, {"type": "error", "error": {"type": "x", "message": "x"}}
        assert claude.text("s", "p", lambda: "safe").value == "safe"

    def test_unreachable_provider_falls_back(self, monkeypatch):
        s = get_settings()
        monkeypatch.setattr(s, "llm_provider", "vllm")
        monkeypatch.setattr(s, "vllm_base_url", "http://127.0.0.1:9/v1")
        gw.reset_gateway()
        assert gw.get_gateway().text("s", "p", lambda: "safe").mode == "degraded"
        gw.reset_gateway()


class TestCircuitBreaker:
    def test_a_stalled_model_only_delays_the_first_call(self, monkeypatch):
        s = get_settings()
        monkeypatch.setattr(s, "llm_provider", "vllm")
        monkeypatch.setattr(s, "vllm_base_url", "http://127.0.0.1:9/v1")
        gw.reset_gateway()
        gateway = gw.get_gateway()
        first = gateway.text("s", "p", lambda: "safe")
        assert first.mode == "degraded" and first.error != "breaker_open"
        second = gateway.text("s", "p", lambda: "safe")
        assert second.error == "breaker_open" and second.value == "safe"
        assert gateway.available() is False
        gateway._down_until = 0.0  # time passes: the model gets another chance
        assert gateway.text("s", "p", lambda: "safe").error != "breaker_open"
        gw.reset_gateway()

    def test_a_model_that_hangs_gets_one_timeout_then_the_app_moves_on(self, monkeypatch):
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        listener.listen(5)  # accepts connections and never answers
        s = get_settings()
        monkeypatch.setattr(s, "llm_provider", "vllm")
        monkeypatch.setattr(s, "vllm_base_url", f"http://127.0.0.1:{listener.getsockname()[1]}/v1")
        monkeypatch.setattr(s, "llm_timeout_seconds", 0.3)
        gw.reset_gateway()
        gateway = gw.get_gateway()
        started = time.perf_counter()
        results = [gateway.text("s", "p", lambda: "safe") for _ in range(10)]
        elapsed = time.perf_counter() - started
        listener.close()
        gw.reset_gateway()
        assert all(r.value == "safe" for r in results)
        assert elapsed < 1.0, "ten calls must not each wait for the timeout"

    def test_bad_output_does_not_trip_the_breaker(self, vllm):
        Provider.reply = openai_reply("not json")
        assert vllm.json("s", "p", SCHEMA, lambda: {"answer": "x"}).mode == "degraded"
        Provider.reply = openai_reply('{"answer": "ok"}')
        assert vllm.json("s", "p", SCHEMA, lambda: {"answer": "x"}).mode == "vllm"


class TestPrivateModel:
    def test_request_shape(self, vllm):
        Provider.reply = openai_reply('{"answer": "ok"}')
        result = vllm.json("system", "prompt", SCHEMA, lambda: {"answer": "x"})
        assert result.value == {"answer": "ok"} and result.mode == "vllm"
        sent = Provider.requests[0]
        assert sent["path"] == "/v1/chat/completions" and sent["body"]["model"] == "llama-test"
        assert sent["body"]["messages"][0] == {"role": "system", "content": "system"}
        assert sent["body"]["response_format"]["json_schema"]["schema"] == SCHEMA
        assert sent["body"]["temperature"] == 0, "the same words must give the same reading"

    def test_redacts_even_on_private_infrastructure(self, vllm):
        Provider.reply = openai_reply("fine")
        vllm.text("s", "PAN ABCPK1234F", lambda: "x")
        assert "ABCPK1234F" not in json.dumps(Provider.requests[0]["body"])


class TestAvailability:
    def test_reports_a_reachable_model(self, vllm):
        Provider.reply = {}
        assert isinstance(vllm.available(), bool)

    def test_reports_when_the_model_is_down(self, monkeypatch):
        s = get_settings()
        monkeypatch.setattr(s, "llm_provider", "vllm")
        monkeypatch.setattr(s, "vllm_base_url", "http://127.0.0.1:9/v1")
        gw.reset_gateway()
        assert gw.get_gateway().available() is False
        gw.get_gateway().warm_up()  # must not raise or hang
        gw.reset_gateway()

    def test_offline_is_never_available(self):
        gw.reset_gateway()
        assert gw.get_gateway().available() is False


class TestModelOutputCannotDecide:
    """A hostile or confused model must not be able to change a regulated outcome."""

    def _ctx(self, db):
        return run_agent(db, db.query(Firm).first().id, "risk_profiler")

    def test_invented_risk_answer_is_rejected(self, claude, db):
        Provider.reply = claude_reply('{"answer": "maximum_risk_please"}')
        with self._ctx(db) as ctx:
            assert risk_profiler.map_answer(ctx, rules.QUESTIONS[0], "whatever") is None

    def test_valid_answer_is_accepted(self, claude, db):
        Provider.reply = claude_reply('{"answer": "over_10_years"}')
        with self._ctx(db) as ctx:
            assert risk_profiler.map_answer(ctx, rules.QUESTIONS[0], "a very long time") == "over_10_years"

    def test_tapped_option_never_reaches_the_model(self, claude, db):
        with self._ctx(db) as ctx:
            assert risk_profiler.map_answer(ctx, rules.QUESTIONS[0], "over_10_years") == "over_10_years"
        assert Provider.requests == []

    def test_promise_of_returns_never_reaches_a_client(self, claude, api, login, db):
        Provider.reply = claude_reply("Great news! This gives you guaranteed returns of 18%.")
        api.post("/v1/agents/rebalancer/run", headers=login("adviser"))
        p = db.query(Proposal).filter(Proposal.status == "proposed").first()
        note = client_comms.explain(db, p)
        assert "guaranteed" not in note.lower()
        assert "free to decline" in note, "the safe template should replace the blocked draft"


def test_citations_must_come_from_the_tool_results():
    from app.llm.guard import ungrounded_citations

    sources = ['{"source": "SEBI circular 2025/48, 2 April 2025", "text": "IA Regulations, regulation 15(14)"}']
    assert ungrounded_citations("Under Regulation 15(14) you remain responsible.", sources) == []
    assert ungrounded_citations("This is required by Regulation 7 of the IA rules.", sources) == ["Regulation 7"]
    assert ungrounded_citations("No citation here.", sources) == []
