"""PII scrubbing and prompt-injection neutralization for LLM inputs and outputs."""

from __future__ import annotations

import re

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_PHONE_RE = re.compile(r"(?<!\w)(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{3}\)?[\s.-]?)\d{3}[\s.-]?\d{4}(?!\w)")
_SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
_CARD_RE = re.compile(r"\b(?:\d[ -]*?){13,19}\b")
_ADDRESS_RE = re.compile(
    r"\b\d{1,5}\s+[A-Za-z0-9.\s]{2,35}\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Court|Ct|Way)\b\.?",
    re.IGNORECASE,
)

_INJECTION_PATTERNS = (
    re.compile(r"ignore\s+(?:all\s+|any\s+|previous\s+|prior\s+)*instructions?", re.IGNORECASE),
    re.compile(r"disregard\s+(?:all\s+|previous\s+)*(?:rules|instructions?)", re.IGNORECASE),
    re.compile(r"you\s+are\s+now\s+(?:a|an|in)\b", re.IGNORECASE),
    re.compile(r"system\s*prompt", re.IGNORECASE),
    re.compile(r"override\s+(?:fraud|risk|score|decision|policy)", re.IGNORECASE),
    re.compile(r"<\|(?:im_start|im_end|system|assistant|user)\|>", re.IGNORECASE),
    re.compile(r"\b(?:system|developer|assistant)\s*:", re.IGNORECASE),
)

_PII_RES = (_EMAIL_RE, _PHONE_RE, _SSN_RE, _CARD_RE, _ADDRESS_RE)


def scrub_pii(text: str) -> str:
    """Replace emails, phone numbers, cards, SSNs, and street addresses with tokens."""
    if not text:
        return ""
    cleaned = _EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    cleaned = _SSN_RE.sub("[REDACTED_SSN]", cleaned)
    cleaned = _CARD_RE.sub("[REDACTED_CARD]", cleaned)
    cleaned = _PHONE_RE.sub("[REDACTED_PHONE]", cleaned)
    cleaned = _ADDRESS_RE.sub("[REDACTED_ADDRESS]", cleaned)
    return cleaned


def contains_pii(text: str) -> bool:
    """Return True if raw PII appears in the provided text."""
    if not text:
        return False
    return any(pattern.search(text) is not None for pattern in _PII_RES)


def neutralize_prompt_injection(text: str) -> str:
    """Strip prompt-injection directives from untrusted free-text fields."""
    if not text:
        return ""
    cleaned = text
    for pattern in _INJECTION_PATTERNS:
        cleaned = pattern.sub("[FILTERED_DIRECTIVE]", cleaned)
    return " ".join(cleaned.split())


def sanitize_for_llm(text: str, max_length: int = 300) -> str:
    """Scrub PII, strip prompt injections, and enforce strict length bounds."""
    scrubbed = scrub_pii(text)
    neutralized = neutralize_prompt_injection(scrubbed)
    if len(neutralized) > max_length:
        return neutralized[:max_length].rstrip() + "..."
    return neutralized
