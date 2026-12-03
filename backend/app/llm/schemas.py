"""Strict Pydantic schemas for bounded LLM explanations and notification copy."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class FraudHoldExplanation(BaseModel):
    """Structured auditor explanation strictly bound to deterministic fraud facts."""

    model_config = ConfigDict(extra="forbid")

    summary: str = Field(..., min_length=12, max_length=400)
    key_risk_indicators: list[str] = Field(..., min_length=1, max_length=5)
    recommended_auditor_action: Literal[
        "MANUAL_REVIEW",
        "VERIFY_IDENTITY",
        "CONTACT_CUSTOMER",
        "ESCALATE",
    ]
    deterministic_risk_score: int = Field(..., ge=0, le=100)
    deterministic_decision: Literal["HOLD", "REJECT"]


class CustomerNotificationDraft(BaseModel):
    """Structured customer notification message bound to verified order outcomes."""

    model_config = ConfigDict(extra="forbid")

    subject: str = Field(..., min_length=5, max_length=120)
    body: str = Field(..., min_length=15, max_length=600)
    tone: Literal["REASSURING", "INFORMATIVE", "ACTION_REQUIRED"]
