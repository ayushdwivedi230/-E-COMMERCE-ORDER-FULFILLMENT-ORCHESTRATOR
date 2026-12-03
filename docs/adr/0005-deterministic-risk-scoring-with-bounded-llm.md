# ADR-0005: Deterministic Fraud Scoring with Strictly Bounded LLM Augmentation

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

LLMs are non-deterministic, susceptible to prompt injection inside customer-supplied notes/addresses, and unsafe for monetary arithmetic, inventory locking, or binary approve/reject compliance enforcement.

## Decision

1. Validation, inventory locks, pricing, fraud risk scores (`0–100`), hold decisions (`>= 70`), and dispatch routing remain **100% deterministic Python/SQL**.
2. A provider-agnostic `LLMClient` (`fake | openai | gemini | anthropic`) is permitted **only** for drafting plain-English auditor fraud summaries (`FraudHoldExplanation`) and customer notification copy (`CustomerNotificationDraft`).
3. Every input undergoes PII scrubbing and injection filtering (`sanitizer.py`), and every output undergoes strict Pydantic validation + contradiction/amount/PII rejection with deterministic template fallback.

## Consequences

- **Positive:** Zero hallucinations in financial totals or risk decisions, full offline determinism in CI (`FakeLLMClient`), and resilience against upstream LLM outages or adversarial inputs.
- **Negative / Mitigation:** Natural-language prose falls back to structured templates when external LLM guardrails reject unsafe output.
