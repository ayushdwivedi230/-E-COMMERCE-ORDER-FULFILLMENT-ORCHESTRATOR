# ADR-0004: Fixed-Point `Decimal` Arithmetic over Binary Floating Point

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Financial line items, percentage discounts (`WELCOME10`, 5% bulk discount), sales tax (8%), and shipping fees are prone to binary IEEE-754 representation drift (`0.1 + 0.2 != 0.3`) when computed in Python `float`.

## Decision

All catalog prices, subtotals, discounts, taxes, shipping costs, and order totals use Python `decimal.Decimal` quantized explicitly to 2 decimal places via `ROUND_HALF_UP`, mapped to SQL `NUMERIC(10, 2)` columns.

## Consequences

- **Positive:** Penny-accurate invoices and deterministic pricing assertions across SQLite and PostgreSQL.
- **Negative / Mitigation:** Requires explicit JSON string/numeric serialization boundaries at API schemas; handled consistently via Pydantic and `quantize_currency`.
