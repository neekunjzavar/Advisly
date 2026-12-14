"""The single route to any model.

Three rules live here so that no agent can get them wrong:

1. Identifiers are redacted before a prompt leaves the process.
2. Every call has a deterministic fallback, so an outage degrades an agent instead of
   stopping it, and the run records which mode actually produced the output.
3. Model output is data. Callers validate it against a fixed schema, and no regulatory
   number or decision ever comes from here.
"""
import base64
import json
import logging
import re
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import anthropic
import httpx

from ..config import get_settings

log = logging.getLogger(__name__)

_FALLBACK_BETA = "server-side-fallback-2026-07-01"
BREAKER_SECONDS = 45.0
_REDACTIONS = [
    (re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b"), "[PAN]"),
    (re.compile(r"\b\d{4}[ -]?\d{4}[ -]?\d{4}\b"), "[AADHAAR]"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[EMAIL]"),
    (re.compile(r"(?<!\d)(?:\+91[ -]?)?[6-9]\d{9}(?!\d)"), "[PHONE]"),
]


def redact(text: str) -> str:
    for pattern, token in _REDACTIONS:
        text = pattern.sub(token, text)
    return text


@dataclass
class LLMResult:
    value: Any
    mode: str  # anthropic | vllm | offline | degraded
    model: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    error: str = ""


class LLMUnavailable(Exception):
    pass


class Gateway:
    def __init__(self):
        self.settings = get_settings()
        self._anthropic: anthropic.Anthropic | None = None
        self._available = False
        self._checked_at = -1000.0
        self._down_until = 0.0

    @property
    def provider(self) -> str:
        return self.settings.resolved_llm_provider

    @property
    def model(self) -> str:
        return {"anthropic": self.settings.anthropic_model, "vllm": self.settings.vllm_model}.get(self.provider, "")

    def _claude(self) -> anthropic.Anthropic:
        if self._anthropic is None:
            self._anthropic = anthropic.Anthropic(
                api_key=self.settings.anthropic_api_key or None,
                timeout=self.settings.llm_timeout_seconds,
            )
        return self._anthropic

    # --- Public calls -----------------------------------------------------------------

    def text(self, system: str, prompt: str, fallback: Callable[[], str], max_tokens: int = 1500) -> LLMResult:
        return self._guarded(lambda: self._dispatch(system, [_user(redact(prompt))], None, max_tokens), fallback)

    def chat(self, system: str, messages: list[dict], fallback: Callable[[], str], max_tokens: int = 1500) -> LLMResult:
        clean = [{"role": m["role"], "content": redact(m["content"])} for m in messages]
        return self._guarded(lambda: self._dispatch(system, clean, None, max_tokens), fallback)

    def json(self, system: str, prompt: str, schema: dict, fallback: Callable[[], dict], max_tokens: int = 1500) -> LLMResult:
        def call() -> LLMResult:
            result = self._dispatch(system, [_user(redact(prompt))], schema, max_tokens)
            result.value = json.loads(result.value)
            return result
        return self._guarded(call, fallback)

    def vision_json(self, system: str, prompt: str, image: bytes, media_type: str, schema: dict,
                    fallback: Callable[[], dict], max_tokens: int = 1000) -> LLMResult:
        """Read a document image. The image cannot be redacted, so private mode is the safer default here."""
        def call() -> LLMResult:
            result = self._vision(system, prompt, image, media_type, schema, max_tokens)
            result.value = json.loads(result.value)
            return result
        return self._guarded(call, fallback)

    def available(self) -> bool:
        """Whether the configured model answers right now. Cached, so that pages stay fast."""
        if self.provider == "offline":
            return False
        if self.provider == "anthropic":
            return True  # a failed call degrades on its own; probing would spend money
        now = time.monotonic()
        if now < self._down_until:
            return False
        if now - self._checked_at > 20:
            try:
                headers = {"Authorization": f"Bearer {self.settings.vllm_api_key}"} if self.settings.vllm_api_key else {}
                url = f"{self.settings.vllm_base_url.rstrip('/')}/models"
                self._available = httpx.get(url, headers=headers, timeout=1.5).status_code == 200
            except httpx.HTTPError:
                self._available = False
            self._checked_at = now
        return self._available

    def warm_up(self) -> None:
        """Load a self-hosted model at startup, so that the first client is not the one who waits."""
        if self.provider == "vllm" and self.available():
            # The first structured call is slow too, so warm both paths before anyone is watching.
            self.text("Reply with one word.", "Ready?", lambda: "", max_tokens=5)
            schema = {"type": "object", "additionalProperties": False,
                      "properties": {"sentiment": {"type": "number"}, "summary": {"type": "string"}},
                      "required": ["sentiment", "summary"]}
            for _ in range(2):
                result = self.json("Rate this headline.", "Fund reports stable flows.", schema, lambda: {}, max_tokens=60)
            log.info("LLM warm-up finished in mode %s", result.mode)

    # --- Internals --------------------------------------------------------------------

    def _guarded(self, call: Callable[[], LLMResult], fallback: Callable[[], Any]) -> LLMResult:
        if self.provider == "offline":
            return LLMResult(fallback(), "offline")
        if time.monotonic() < self._down_until:
            return LLMResult(fallback(), "degraded", error="breaker_open")
        try:
            return call()
        except (LLMUnavailable, anthropic.APIError, httpx.HTTPError, json.JSONDecodeError, KeyError, IndexError) as exc:
            log.warning("LLM call failed, using deterministic fallback: %s", exc)
            if isinstance(exc, httpx.TransportError | anthropic.APIConnectionError):
                # Do not make every following request wait for the same timeout.
                self._down_until = time.monotonic() + BREAKER_SECONDS
                self._checked_at = -1000.0
            return LLMResult(fallback(), "degraded", error=type(exc).__name__)

    def _dispatch(self, system: str, messages: list[dict], schema: dict | None, max_tokens: int) -> LLMResult:
        if self.provider == "anthropic":
            return self._call_claude(system, messages, schema, max_tokens)
        if self.provider == "vllm":
            return self._call_vllm(system, messages, schema, max_tokens)
        raise LLMUnavailable(f"unknown provider {self.provider}")

    def _vision(self, system: str, prompt: str, image: bytes, media_type: str, schema: dict, max_tokens: int) -> LLMResult:
        encoded = base64.b64encode(image).decode()
        if self.provider == "anthropic":
            content = [
                {"type": "image", "source": {"type": "base64", "media_type": media_type, "data": encoded}},
                {"type": "text", "text": prompt},
            ]
            return self._call_claude(system, [{"role": "user", "content": content}], schema, max_tokens)
        content = [
            {"type": "image_url", "image_url": {"url": f"data:{media_type};base64,{encoded}"}},
            {"type": "text", "text": prompt},
        ]
        return self._call_vllm(system, [{"role": "user", "content": content}], schema, max_tokens)

    def _call_claude(self, system: str, messages: list[dict], schema: dict | None, max_tokens: int) -> LLMResult:
        output_config: dict[str, Any] = {"effort": "low"}
        if schema is not None:
            output_config["format"] = {"type": "json_schema", "schema": schema}
        kwargs: dict[str, Any] = {
            "model": self.settings.anthropic_model,
            "max_tokens": max_tokens,
            "system": system,
            "messages": messages,
            "output_config": output_config,
        }
        client = self._claude()
        if self.settings.anthropic_fallbacks:
            response = client.beta.messages.create(betas=[_FALLBACK_BETA], fallbacks="default", **kwargs)
        else:
            response = client.messages.create(**kwargs)
        if response.stop_reason == "refusal":
            raise LLMUnavailable("model declined the request")
        if response.stop_reason == "max_tokens":
            raise LLMUnavailable("response truncated at max_tokens")
        text = next((b.text for b in response.content if b.type == "text"), "")
        if not text:
            raise LLMUnavailable("empty response")
        return LLMResult(text, "anthropic", response.model, response.usage.input_tokens, response.usage.output_tokens)

    def _call_vllm(self, system: str, messages: list[dict], schema: dict | None, max_tokens: int) -> LLMResult:
        """OpenAI-compatible endpoint on self-hosted vLLM. Also works against a local Ollama."""
        body: dict[str, Any] = {
            "model": self.settings.vllm_model,
            "max_tokens": max_tokens,
            "messages": [{"role": "system", "content": system}, *messages],
            "temperature": 0,  # the same words must give the same reading
        }
        if self.settings.vllm_seed >= 0:
            body["seed"] = self.settings.vllm_seed
        if schema is not None:
            body["response_format"] = {"type": "json_schema", "json_schema": {"name": "output", "schema": schema}}
        if self.settings.vllm_keep_alive:
            body["keep_alive"] = self.settings.vllm_keep_alive
        headers = {"Authorization": f"Bearer {self.settings.vllm_api_key}"} if self.settings.vllm_api_key else {}
        response = httpx.post(f"{self.settings.vllm_base_url.rstrip('/')}/chat/completions", json=body, headers=headers,
                              timeout=self.settings.llm_timeout_seconds)
        response.raise_for_status()
        data = response.json()
        usage = data.get("usage", {})
        return LLMResult(data["choices"][0]["message"]["content"], "vllm", self.settings.vllm_model,
                         usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0))


def _user(text: str) -> dict:
    return {"role": "user", "content": text}


_gateway: Gateway | None = None


def get_gateway() -> Gateway:
    global _gateway
    if _gateway is None:
        _gateway = Gateway()
    return _gateway


def reset_gateway() -> None:
    global _gateway
    _gateway = None
