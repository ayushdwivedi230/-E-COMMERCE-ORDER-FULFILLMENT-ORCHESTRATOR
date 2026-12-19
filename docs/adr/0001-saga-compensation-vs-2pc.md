# ADR-0001: Saga Compensation over Distributed Two-Phase Commit (2PC)

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Order fulfillment spans multiple logically distinct capabilities: structural validation, inventory reservation, deterministic fraud risk evaluation, dynamic pricing/discounting, shipment dispatch, and customer notifications. If an order clears inventory reservation but fails fraud screening (`fraud_score >= 70`) or hits a downstream dispatch exception, reserved stock must be returned reliably without orphaned holds or blocked inventory.

## Decision

Implement an orchestrated **Saga with Explicit Compensation** (`OrderFulfillmentOrchestrator` + `OrderStatus` state machine + `InventoryService.release_reservations`) backed by PostgreSQL ACID transactions rather than a cross-service 2PC coordinator.

## Consequences

- **Positive:** No blocking coordinator locks held across slow external I/O or human fraud-auditor review delays (minutes to hours). Idempotent compensation (`WHERE status = 'RESERVED' -> 'RELEASED'`) makes retries safe without double-restoring stock.
- **Negative / Mitigation:** Between reservation and release, stock is temporarily unavailable to other shoppers; mitigated cleanly via automatic rollback on fraud hold and a periodic TTL reaper reclaiming abandoned `RESERVED` rows past `RESERVATION_TTL_MINUTES`.
