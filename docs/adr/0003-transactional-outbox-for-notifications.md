# ADR-0003: Transactional Outbox with Idempotent Consumers

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Publishing customer notifications directly inside HTTP/worker execution creates a dual-write hazard: if the process commits the order state to PostgreSQL and crashes before publishing (or publishes and crashes before marking complete), notifications are lost or sent twice.

## Decision

Persist `OutboxEvent` rows into the `outbox` table **inside the same database transaction** as the order state transition. A Celery relay task (`OutboxService.relay_pending_events`) locks pending rows with `FOR UPDATE SKIP LOCKED` and delivers them into `delivered_notifications` keyed by unique `idempotency_key`.

## Consequences

- **Positive:** Guaranteed at-least-once delivery from database state and effectively-once observable notifications even across crash-and-replay scenarios.
- **Negative / Mitigation:** Slight notification dispatch latency (sub-second eager trigger or 10s Beat polling); keeps order processing decoupled from transient SMTP/webhook outages.
