"""Export historical order runs, timeline events, and agent logs to JSONL on demand."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from sqlalchemy import select

from backend.app.database import SessionLocal
from backend.app.models.agent_log import AgentLog
from backend.app.models.order import Order, OrderEvent


def export_orders_to_jsonl(output_path: Path) -> int:
    """Export persisted orders + events + agent logs into JSONL lines."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with SessionLocal() as db:
        orders = list(db.execute(select(Order).order_by(Order.created_at.asc())).scalars().all())
        with output_path.open("w", encoding="utf-8") as handle:
            for order in orders:
                events = list(
                    db.execute(
                        select(OrderEvent).where(OrderEvent.order_id == order.id).order_by(OrderEvent.created_at.asc())
                    )
                    .scalars()
                    .all()
                )
                logs = list(
                    db.execute(select(AgentLog).where(AgentLog.order_id == order.id).order_by(AgentLog.id.asc()))
                    .scalars()
                    .all()
                )
                record = {
                    "order_id": order.id,
                    "customer_id": order.customer_id,
                    "status": order.status,
                    "total_amount": str(order.total_amount),
                    "created_at": order.created_at.isoformat() if order.created_at else None,
                    "events": [
                        {
                            "from_status": ev.from_status,
                            "to_status": ev.to_status,
                            "actor": ev.actor,
                            "reason": ev.reason,
                            "created_at": ev.created_at.isoformat() if ev.created_at else None,
                        }
                        for ev in events
                    ],
                    "agent_logs": [
                        {
                            "agent_name": log.agent_name,
                            "status": log.status,
                            "duration_ms": log.duration_ms,
                            "summary": log.summary,
                        }
                        for log in logs
                    ],
                }
                handle.write(json.dumps(record) + "\n")
                count += 1
    return count


def main() -> None:
    parser = argparse.ArgumentParser(description="Export order execution logs from database")
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("exports/order_runs.jsonl"),
        help="Destination JSONL file path",
    )
    args = parser.parse_args()
    exported = export_orders_to_jsonl(args.output)
    print(f"Exported {exported} order records to {args.output}")


if __name__ == "__main__":
    main()
