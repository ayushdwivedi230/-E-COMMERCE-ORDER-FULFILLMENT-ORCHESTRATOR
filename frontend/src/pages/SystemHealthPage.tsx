import React, { useCallback, useEffect, useState } from "react";
import { ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import {
  ROOT_BASE,
  cleanupExpiredReservations,
  fetchExecutionRunLogs,
  fetchHealthStatus,
  fetchReadyStatus,
} from "../api";
import type { RunLogSummary, SystemHealthResponse, SystemReadyResponse } from "../types";
import {
  Button,
  ConfirmDialog,
  DataTable,
  ErrorState,
  MetricCard,
  PageHeader,
  SectionHeader,
  StatusBadge,
  useToast,
} from "../components/ui";
import type { ColumnDef } from "../components/ui/DataTable";

interface SystemHealthPageProps {
  onViewOrder: (orderId: string) => void;
  userRole?: string | null;
}

export const SystemHealthPage: React.FC<SystemHealthPageProps> = ({
  onViewOrder,
  userRole,
}) => {
  const { pushToast } = useToast();
  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [ready, setReady] = useState<SystemReadyResponse | null>(null);
  const [runs, setRuns] = useState<RunLogSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState<boolean>(false);
  const [cleaning, setCleaning] = useState<boolean>(false);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, r] = await Promise.all([fetchHealthStatus(), fetchReadyStatus()]);
      setHealth(h);
      setReady(r);
      try {
        const logRows = await fetchExecutionRunLogs(15);
        setRuns(logRows);
      } catch {
        setRuns([]);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to query health probes");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchHealthStatus(), fetchReadyStatus()])
      .then(async ([h, r]) => {
        if (cancelled) return;
        setHealth(h);
        setReady(r);
        try {
          const logRows = await fetchExecutionRunLogs(15);
          if (!cancelled) setRuns(logRows);
        } catch {
          if (!cancelled) setRuns([]);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to query health probes");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCleanupExpired = async () => {
    setCleaning(true);
    try {
      const res = await cleanupExpiredReservations();
      pushToast(
        "success",
        "Reservation Reaper Executed",
        `Released ${res.released_reservations} expired hold(s).`,
      );
      setCleanupOpen(false);
      await loadDiagnostics();
    } catch (err: unknown) {
      pushToast("error", "Reaper Failed", err instanceof Error ? err.message : "Admin role required");
    } finally {
      setCleaning(false);
    }
  };

  const runColumns: ColumnDef<RunLogSummary>[] = [
    {
      key: "order_id",
      header: "Order ID",
      render: (r) => (
        <span className="font-mono text-[12px] font-semibold text-[var(--accent-primary)]">
          {r.order_id}
        </span>
      ),
    },
    {
      key: "customer_id",
      header: "Customer",
      render: (r) => <span className="font-mono text-[12px]">{r.customer_id}</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: "total_amount",
      header: "Total",
      align: "right",
      render: (r) => (
        <span className="font-mono tabular-nums">${Number(r.total_amount || 0).toFixed(2)}</span>
      ),
    },
    {
      key: "created_at",
      header: "Timestamp",
      align: "right",
      render: (r) => (
        <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
          {r.created_at ? new Date(r.created_at).toLocaleString() : "—"}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="System Health & Diagnostics"
        description="Live readiness probes, infrastructure dependencies, Prometheus endpoint, and admin maintenance."
        actions={
          <>
            <a
              href={`${ROOT_BASE}/metrics`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] text-[13px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] transition-colors"
            >
              <span>Prometheus /metrics</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            {userRole === "admin" && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={() => setCleanupOpen(true)}
              >
                Reap Expired Locks
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={loadDiagnostics}
            >
              Refresh
            </Button>
          </>
        }
      />

      {error ? (
        <ErrorState message={error} onRetry={loadDiagnostics} />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricCard
            label="API Liveness (/health)"
            value={health?.status || "CHECKING"}
            tone={health?.status === "HEALTHY" ? "success" : "warning"}
            sublabel={health?.build_version}
          />
          <MetricCard
            label="Readiness (/ready)"
            value={ready?.status || "CHECKING"}
            tone={ready?.status === "READY" ? "success" : "warning"}
            sublabel={`Environment: ${health?.environment || "—"}`}
          />
          <MetricCard
            label="Database Check"
            value={ready?.checks.database || "UNKNOWN"}
            tone={ready?.checks.database === "UP" ? "success" : "error"}
            sublabel="SELECT 1 verification"
          />
          <MetricCard
            label="Redis Broker Check"
            value={ready?.checks.redis || "UNKNOWN"}
            tone={ready?.checks.redis === "UP" ? "success" : "warning"}
            sublabel="Celery & rate-limit store"
          />
        </div>
      )}

      <div className="space-y-3">
        <SectionHeader
          title="Recent Order Audit Runs"
          description="Available when signed in as Fraud Auditor or Admin (/api/orders/runs/logs)."
        />
        <DataTable
          columns={runColumns}
          rows={runs}
          rowKey={(r) => r.order_id}
          loading={loading}
          onRowClick={(r) => onViewOrder(r.order_id)}
          emptyTitle="No run summaries visible"
          emptyDescription="Sign in as Fraud Auditor or Admin to inspect historical database run records."
        />
      </div>

      <ConfirmDialog
        open={cleanupOpen}
        onClose={() => setCleanupOpen(false)}
        onConfirm={handleCleanupExpired}
        title="Release Expired Inventory Reservations"
        message="Reclaims any RESERVED locks older than RESERVATION_TTL_MINUTES back into catalog stock."
        confirmLabel="Run Reaper"
        loading={cleaning}
      />
    </div>
  );
};
