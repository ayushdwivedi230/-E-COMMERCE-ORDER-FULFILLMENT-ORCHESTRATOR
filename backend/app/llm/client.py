"""Provider-agnostic LLM client with validation, PII/contradiction guards, and fallback."""

from __future__ import annotations

import json
import re
from abc import ABC, abstractmethod
from decimal import Decimal
from typing import Any, Optional
from urllib import error as urllib_error
from urllib import request as urllib_request

from pydantic import ValidationError

from backend.app.config import settings
from backend.app.llm.sanitizer import contains_pii, sanitize_for_llm, scrub_pii
from backend.app.llm.schemas import CustomerNotificationDraft, FraudHoldExplanation
from backend.app.observability.metrics import llm_calls_total

_CURRENCY_AMOUNT_RE = re.compile(r"\$\s*(\d+(?:,\d{3})*(?:\.\d{1,2})?)")
_CONTRADICTION_RE = re.compile(
    r"\b(?:low\s+risk|no\s+fraud|risk[\s-]+free|auto[\s-]?approved?|safe\s+to\s+ship\s+immediately|score\s+is\s+0)\b",
    re.IGNORECASE,
)


def _extract_json_object(raw_text: str) -> dict[str, Any]:
    text = raw_text.strip()
    if text.startswith("```"):
        lines = [line for line in text.splitlines() if not line.strip().startswith("```")]
        text = "\n".join(lines).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end != -1 and end > start:
        text = text[start : end + 1]
    loaded = json.loads(text)
    if not isinstance(loaded, dict):
        raise ValueError("LLM output must be a JSON object")
    return loaded


def _amounts_match_verified(text: str, verified_total: Decimal) -> bool:
    """Verify every dollar figure mentioned by LLM copy matches verified_total."""
    expected_str = f"{verified_total:.2f}"
    expected_num = Decimal(expected_str)
    for match in _CURRENCY_AMOUNT_RE.finditer(text):
        raw_num = match.group(1).replace(",", "")
        try:
            mentioned = Decimal(raw_num)
        except Exception:
            return False
        if abs(mentioned - expected_num) > Decimal("0.01"):
            return False
    return True


def build_fallback_fraud_explanation(
    order_id: str,
    risk_score: int,
    decision: str,
    flags: list[str],
    verified_total: Decimal,
) -> FraudHoldExplanation:
    """Deterministic template explanation used when LLM is disabled or fails guards."""
    safe_decision: str = "REJECT" if str(decision).upper() == "REJECT" else "HOLD"
    clean_flags = [sanitize_for_llm(flag, max_length=90) for flag in flags if flag][:5]
    if not clean_flags:
        clean_flags = ["Automated rule-based fraud threshold exceeded"]

    action = "ESCALATE" if risk_score >= 85 else ("VERIFY_IDENTITY" if risk_score >= 60 else "MANUAL_REVIEW")
    summary = (
        f"Order {order_id} (${verified_total:.2f}) triggered decision {safe_decision} "
        f"with deterministic risk score {risk_score}/100 due to: {', '.join(clean_flags[:2])}."
    )[:400]
    return FraudHoldExplanation(
        summary=summary,
        key_risk_indicators=clean_flags,
        recommended_auditor_action=action,  # type: ignore[arg-type]
        deterministic_risk_score=max(0, min(100, int(risk_score))),
        deterministic_decision=safe_decision,  # type: ignore[arg-type]
    )


def build_fallback_notification_draft(
    order_id: str,
    status: str,
    verified_total: Decimal,
    hold_reason: Optional[str] = None,
) -> CustomerNotificationDraft:
    """Deterministic customer notification template preserving verified amounts and status."""
    normalized = str(status).upper()
    if normalized in {"HELD", "HELD_FOR_REVIEW"}:
        reason_snippet = sanitize_for_llm(hold_reason or "additional security verification", 120)
        return CustomerNotificationDraft(
            subject=f"Order {order_id} Under Security Review",
            body=(
                f"Your order {order_id} totaling ${verified_total:.2f} is temporarily held "
                f"for {reason_snippet}. Our compliance team will update you shortly."
            )[:600],
            tone="ACTION_REQUIRED",
        )
    if normalized in {"REJECTED_FRAUD", "CANCELLED"}:
        return CustomerNotificationDraft(
            subject=f"Order {order_id} Cancelled",
            body=(
                f"Your order {order_id} totaling ${verified_total:.2f} has been cancelled and any "
                "reserved inventory has been released."
            )[:600],
            tone="INFORMATIVE",
        )
    return CustomerNotificationDraft(
        subject=f"Order {order_id} Confirmed & Dispatched",
        body=(
            f"Thank you for your order {order_id}. Total charged is ${verified_total:.2f} "
            "and your shipment has been scheduled for dispatch."
        )[:600],
        tone="REASSURING",
    )


class BaseLLMClient(ABC):
    """Abstract base for provider-agnostic LLM clients with strict verification."""

    provider_name: str = "base"

    def __init__(self, timeout_seconds: Optional[float] = None, max_retries: Optional[int] = None):
        self.timeout_seconds = timeout_seconds or settings.LLM_TIMEOUT_SECONDS
        self.max_retries = max_retries if max_retries is not None else settings.LLM_MAX_RETRIES

    @abstractmethod
    def _complete_json(self, system_prompt: str, user_prompt: str) -> str:
        """Execute provider call and return raw JSON text."""

    def generate_fraud_explanation(
        self,
        order_id: str,
        risk_score: int,
        decision: str,
        flags: list[str],
        verified_total: Decimal,
        customer_notes: str = "",
    ) -> FraudHoldExplanation:
        """Generate an auditor fraud explanation bounded to deterministic facts."""
        if not settings.ENABLE_LLM_REASONING:
            llm_calls_total.labels(
                provider=self.provider_name, purpose="fraud_explanation", outcome="fallback_disabled"
            ).inc()
            return build_fallback_fraud_explanation(order_id, risk_score, decision, flags, verified_total)

        sanitized_flags = [sanitize_for_llm(f, max_length=100) for f in flags if f][:5]
        sanitized_notes = sanitize_for_llm(customer_notes, max_length=160)
        expected_decision = "REJECT" if str(decision).upper() == "REJECT" else "HOLD"
        system_prompt = (
            "You are a compliance assistant summarizing deterministic fraud signals for an auditor. "
            "Return ONLY valid JSON matching schema {summary, key_risk_indicators, "
            "recommended_auditor_action, deterministic_risk_score, deterministic_decision}. "
            "Never contradict deterministic_risk_score or deterministic_decision. Never include PII."
        )
        user_prompt = json.dumps(
            {
                "order_id": order_id,
                "deterministic_risk_score": int(risk_score),
                "deterministic_decision": expected_decision,
                "verified_total": f"{verified_total:.2f}",
                "flags": sanitized_flags,
                "sanitized_notes": sanitized_notes,
            }
        )

        attempts = max(1, int(self.max_retries) + 1)
        for _ in range(attempts):
            try:
                raw = self._complete_json(system_prompt, user_prompt)
                parsed = _extract_json_object(raw)
                result = FraudHoldExplanation.model_validate(parsed)
                if result.deterministic_risk_score != int(risk_score):
                    raise ValueError("LLM contradicted deterministic_risk_score")
                if result.deterministic_decision != expected_decision:
                    raise ValueError("LLM contradicted deterministic_decision")
                if _CONTRADICTION_RE.search(result.summary):
                    raise ValueError("LLM summary contradicted hold/reject status")
                if contains_pii(result.summary) or any(contains_pii(item) for item in result.key_risk_indicators):
                    raise ValueError("LLM output leaked PII")
                if not _amounts_match_verified(result.summary, verified_total):
                    raise ValueError("LLM invented or altered monetary total")
                if str(risk_score) not in result.summary and len(result.summary) < 350:
                    result.summary = (f"[Score {risk_score}/100 {expected_decision}] {result.summary}")[:400]
                llm_calls_total.labels(
                    provider=self.provider_name, purpose="fraud_explanation", outcome="success"
                ).inc()
                return result
            except (ValidationError, ValueError, json.JSONDecodeError, OSError):
                continue

        llm_calls_total.labels(provider=self.provider_name, purpose="fraud_explanation", outcome="fallback_error").inc()
        return build_fallback_fraud_explanation(
            order_id, risk_score, expected_decision, sanitized_flags, verified_total
        )

    def generate_notification_draft(
        self,
        order_id: str,
        status: str,
        verified_total: Decimal,
        customer_name: str,
        hold_reason: Optional[str] = None,
    ) -> CustomerNotificationDraft:
        """Generate customer notification draft grounded in verified order state and total."""
        if not settings.ENABLE_LLM_REASONING:
            llm_calls_total.labels(
                provider=self.provider_name, purpose="notification", outcome="fallback_disabled"
            ).inc()
            return build_fallback_notification_draft(order_id, status, verified_total, hold_reason)

        safe_first_name = sanitize_for_llm(customer_name.split()[0] if customer_name else "Customer", 30)
        safe_reason = sanitize_for_llm(hold_reason or "", 120)
        system_prompt = (
            "Draft a concise, truthful customer order update in valid JSON: "
            "{subject, body, tone}. Never invent prices, refunds, or tracking numbers. "
            "Never include emails, phones, addresses, or internal fraud rules."
        )
        user_prompt = json.dumps(
            {
                "order_id": order_id,
                "status": str(status).upper(),
                "verified_total": f"{verified_total:.2f}",
                "customer_first_name": safe_first_name,
                "hold_reason": safe_reason,
            }
        )

        attempts = max(1, int(self.max_retries) + 1)
        for _ in range(attempts):
            try:
                raw = self._complete_json(system_prompt, user_prompt)
                parsed = _extract_json_object(raw)
                draft = CustomerNotificationDraft.model_validate(parsed)
                combined = f"{draft.subject} {draft.body}"
                if contains_pii(combined):
                    raise ValueError("LLM notification output contained PII")
                if not _amounts_match_verified(combined, verified_total):
                    raise ValueError("LLM notification output invented wrong amount")
                if str(status).upper() in {"HELD", "HELD_FOR_REVIEW"} and _CONTRADICTION_RE.search(combined):
                    raise ValueError("LLM notification contradicted held status")
                llm_calls_total.labels(provider=self.provider_name, purpose="notification", outcome="success").inc()
                return draft
            except (ValidationError, ValueError, json.JSONDecodeError, OSError):
                continue

        llm_calls_total.labels(provider=self.provider_name, purpose="notification", outcome="fallback_error").inc()
        return build_fallback_notification_draft(order_id, status, verified_total, safe_reason)


class FakeLLMClient(BaseLLMClient):
    """Deterministic zero-network LLM implementation for offline dev, tests, and CI."""

    provider_name = "fake"

    def _complete_json(self, system_prompt: str, user_prompt: str) -> str:
        payload = json.loads(user_prompt)
        if "deterministic_risk_score" in payload:
            score = int(payload["deterministic_risk_score"])
            decision = str(payload["deterministic_decision"])
            order_id = str(payload["order_id"])
            total = str(payload["verified_total"])
            flags = [scrub_pii(str(f)) for f in payload.get("flags", [])][:5] or ["Risk threshold exceeded"]
            action = "ESCALATE" if score >= 85 else ("VERIFY_IDENTITY" if score >= 60 else "MANUAL_REVIEW")
            return json.dumps(
                {
                    "summary": (
                        f"Order {order_id} (${total}) received decision {decision} at score "
                        f"{score}/100 triggered by {flags[0]}."
                    )[:400],
                    "key_risk_indicators": flags,
                    "recommended_auditor_action": action,
                    "deterministic_risk_score": score,
                    "deterministic_decision": decision,
                }
            )

        order_id = str(payload["order_id"])
        status = str(payload["status"]).upper()
        total = str(payload["verified_total"])
        first_name = str(payload.get("customer_first_name") or "Customer")
        reason = str(payload.get("hold_reason") or "verification check")
        if status in {"HELD", "HELD_FOR_REVIEW"}:
            return json.dumps(
                {
                    "subject": f"Action needed: Order {order_id} under review",
                    "body": (
                        f"Hi {first_name}, order {order_id} (${total}) is on hold for "
                        f"{reason or 'verification check'}. We will notify you once review completes."
                    )[:600],
                    "tone": "ACTION_REQUIRED",
                }
            )
        if status in {"REJECTED_FRAUD", "CANCELLED"}:
            return json.dumps(
                {
                    "subject": f"Order {order_id} status: {status}",
                    "body": (f"Hi {first_name}, order {order_id} (${total}) was cancelled following order review.")[
                        :600
                    ],
                    "tone": "INFORMATIVE",
                }
            )
        return json.dumps(
            {
                "subject": f"Order {order_id} confirmed for dispatch",
                "body": (
                    f"Hi {first_name}, your order {order_id} totaling ${total} is confirmed and prepared for dispatch."
                )[:600],
                "tone": "REASSURING",
            }
        )


class OpenAILLMClient(BaseLLMClient):
    """OpenAI Chat Completions JSON adapter using stdlib urllib (zero vendor lock-in)."""

    provider_name = "openai"

    def __init__(self, api_key: str, model_name: str):
        super().__init__()
        self.api_key = api_key
        self.model_name = model_name

    def _complete_json(self, system_prompt: str, user_prompt: str) -> str:
        body = json.dumps(
            {
                "model": self.model_name,
                "response_format": {"type": "json_object"},
                "temperature": 0.1,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
            }
        ).encode("utf-8")
        req = urllib_request.Request(
            "https://api.openai.com/v1/chat/completions",
            data=body,
            headers={
                "Authorization": f"Bearer {self.api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib_request.urlopen(req, timeout=self.timeout_seconds) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return str(data["choices"][0]["message"]["content"])
        except urllib_error.URLError as exc:
            raise OSError(f"OpenAI request failed: {exc}") from exc


class GeminiLLMClient(BaseLLMClient):
    """Google Gemini REST JSON adapter using stdlib urllib."""

    provider_name = "gemini"

    def __init__(self, api_key: str, model_name: str):
        super().__init__()
        self.api_key = api_key
        self.model_name = model_name

    def _complete_json(self, system_prompt: str, user_prompt: str) -> str:
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/{self.model_name}:"
            f"generateContent?key={self.api_key}"
        )
        body = json.dumps(
            {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": [{"parts": [{"text": user_prompt}]}],
                "generationConfig": {"responseMimeType": "application/json", "temperature": 0.1},
            }
        ).encode("utf-8")
        req = urllib_request.Request(
            url,
            data=body,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib_request.urlopen(req, timeout=self.timeout_seconds) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return str(data["candidates"][0]["content"]["parts"][0]["text"])
        except urllib_error.URLError as exc:
            raise OSError(f"Gemini request failed: {exc}") from exc


class AnthropicLLMClient(BaseLLMClient):
    """Anthropic Messages REST adapter using stdlib urllib."""

    provider_name = "anthropic"

    def __init__(self, api_key: str, model_name: str):
        super().__init__()
        self.api_key = api_key
        self.model_name = model_name

    def _complete_json(self, system_prompt: str, user_prompt: str) -> str:
        body = json.dumps(
            {
                "model": self.model_name,
                "max_tokens": 512,
                "system": system_prompt,
                "messages": [{"role": "user", "content": user_prompt}],
            }
        ).encode("utf-8")
        req = urllib_request.Request(
            "https://api.anthropic.com/v1/messages",
            data=body,
            headers={
                "x-api-key": self.api_key,
                "anthropic-version": "2023-06-01",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib_request.urlopen(req, timeout=self.timeout_seconds) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return str(data["content"][0]["text"])
        except urllib_error.URLError as exc:
            raise OSError(f"Anthropic request failed: {exc}") from exc


def get_llm_client() -> BaseLLMClient:
    """Resolve configured LLM provider, safely falling back to FakeLLMClient when no key set."""
    provider = settings.LLM_PROVIDER.lower().strip()
    if provider == "openai" and settings.OPENAI_API_KEY:
        return OpenAILLMClient(settings.OPENAI_API_KEY, settings.MODEL_NAME)
    if provider == "gemini" and settings.GEMINI_API_KEY:
        return GeminiLLMClient(settings.GEMINI_API_KEY, settings.MODEL_NAME)
    if provider == "anthropic" and settings.ANTHROPIC_API_KEY:
        return AnthropicLLMClient(settings.ANTHROPIC_API_KEY, settings.MODEL_NAME)
    return FakeLLMClient()
