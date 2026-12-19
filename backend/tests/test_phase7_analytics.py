"""Tests for Phase 7 aggregated operational & risk analytics endpoint."""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from backend.app.api.analytics import get_analytics_overview
from backend.app.api.operations import load_demo_fixtures
from backend.app.models.user import User
from backend.app.security.auth import require_roles


def test_analytics_overview_aggregations_and_rbac(db_session):
    admin = db_session.query(User).filter(User.email == "admin@orderflow.local").first()
    auditor = db_session.query(User).filter(User.email == "auditor@orderflow.local").first()
    customer = db_session.query(User).filter(User.email == "customer@orderflow.local").first()
    assert admin is not None and auditor is not None and customer is not None

    load_demo_fixtures(db=db_session, current_user=admin)

    # RBAC blocks customers from analytics overview
    gate = require_roles("admin", "fraud_auditor")
    with pytest.raises(HTTPException) as exc:
        gate(current_user=customer)
    assert exc.value.status_code == 403
    assert gate(current_user=auditor).role == "fraud_auditor"

    data = get_analytics_overview(days=30, db=db_session, current_user=admin)
    assert data["window_days"] == 30
    assert data["summary"]["total_orders"] >= 6
    assert data["summary"]["dispatched_orders"] >= 1
    assert data["summary"]["pending_fraud_reviews"] >= 1
    assert data["summary"]["out_of_stock_count"] >= 1
    assert data["summary"]["retried_orders"] >= 1
    assert len(data["stage_durations"]) == 5
    assert len(data["top_products"]) >= 1
    assert len(data["failure_categories"]) == 6
