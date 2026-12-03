# ADR-0002: Atomic Pessimistic Locks + Conditional Updates over Optimistic Retries

- **Status:** Accepted
- **Date:** 2026-12-03

## Context

Read-then-write stock checks (`if product.stock_quantity >= qty: product.stock_quantity -= qty`) allow classic TOCTOU race conditions and negative inventory oversells under parallel checkout traffic.

## Decision

Aggregate items by SKU, acquire PostgreSQL `SELECT ... FOR UPDATE` locks in **deterministic sorted SKU order** (eliminating AB/BA deadlocks), and apply a conditional atomic SQL update:
`UPDATE products SET stock_quantity = stock_quantity - :qty WHERE id = :id AND stock_quantity >= :qty`
enforced alongside database `CHECK (stock_quantity >= 0)` and `UNIQUE (order_id, sku)` constraints.

## Consequences

- **Positive:** Zero oversells proven across 50-thread parallel contention tests on PostgreSQL; multi-SKU orders succeed or fail all-or-nothing inside nested savepoints.
- **Negative / Mitigation:** Row-level serialization narrows throughput on hot single-SKU flash sales compared to optimistic counters; acceptable at current throughput and upgradeable to sharded inventory counters at 10x scale.
