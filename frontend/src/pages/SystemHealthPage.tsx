import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, ExternalLink, RefreshCw, Trash2 } from "lucide-react";
import {
  ApiError,
  ROOT_BASE,
  cleanupExpiredReservations,
  fetchAuditEvents,
  fetchExecutionRunLogs,
  fetchOperationsHealthSummary,
  fetchOrderDetails,
} from "../api";
import { queryKeys } from "../api/queryClient";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  MetricCard,
  PageHeader,
  SearchField,
  SectionHeader,
  Skeleton,
  StatusBadge,
  useToast,
} from "../components/ui";

interface SystemHealthPageProps {
  onViewOrder: (orderId: string) => void;
  onRequireAuth?: () => void;
  userRole?: string | null;
}

export const SystemHealthPage: React.FC<SystemHealthPageProps> = ({
  onViewOrder,
  onRequireAuth,
  userRole,
}) => {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const isAdmin = userRole === "admin";
  const [confirmCleanupOpen, setConfirmCleanupOpen] = useState(false);
  const [inspectInput, setInspectInput] = useState("");
  const [inspectedOrderId, setInspectedOrderId] = useState<string | null>(null);

  const {
    data: healthSummary,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.operationsHealth,
    queryFn: ({ signal }) => fetchOperationsHealthSummary(signal),
    refetchInterval: 15_000,
  });

  const { data: runLogs = [] } = useQuery({
    queryKey: queryKeys.runLogs(20),
    queryFn: ({ signal }) => fetchExecutionRunLogs(20, signal),
    enabled: Boolean(healthSummary),
  });

  const activeInspectId = inspectedOrderId || runLogs[0]?.order_id || null;

  const { data: inspectedOrder } = useQuery({
    queryKey: queryKeys.orderDetails(activeInspectId || "__none__"),
    queryFn: ({ signal }) => fetchOrderDetails(activeInspectId!, signal),
    enabled: Boolean(activeInspectId),
  });

  const { data: inspectedAudit } = useQuery({
    queryKey: queryKeys.auditEvents({ inspector: activeInspectId }),
    queryFn: ({ signal }) => fetchAuditEvents({ order_id: activeInspectId!, limit: 20, signal }),
    enabled: Boolean(activeInspectId),
  });

  const cleanupMutation = useMutation({
    mutationFn: () => cleanupExpiredReservations(),
    onSuccess: async (res) => {
      setConfirmCleanupOpen(false);
      await qc.invalidateQueries({ queryKey: ["products"] });
      await qc.invalidateQueries({ queryKey: queryKeys.operationsHealth });
      pushToast(
        "success",
        "TTL Reaper Complete",
        `Released ${res.released_reservations} expired inventory reservation(s).`,
      );
    },
    onError: (err: unknown) => {
      setConfirmCleanupOpen(false);
      pushToast(
        "error",
        "Cleanup Failed",
        err instanceof Error ? err.message : "Failed to run TTL reaper",
      );
    },
  });

  const isAuthError =
    error instanceof ApiError && (error.status === 401 || error.status === 403);

  return (
    <div className="space-y-5">
      <PageHeader
        title="System Health & Observability"
        description="Live backend dependency probes (PostgreSQL, Redis, Celery Workers, Outbox Relay) with automatic unmount cleanup."
        meta={
          healthSummary && (
            <Badge tone="neutral" mono>
              Checked {new Date(healthSummary.checked_at).toLocaleTimeString()}
            </Badge>
          )
        }
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <a
              href={`${ROOT_BASE}/metrics`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] border border-[var(--border-default)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              <span>Prometheus /metrics</span>
              <ExternalLink className="w-3 h-3" />
            </a>
            {healthSummary?.grafana_url && (
              <a
                href={healthSummary.grafana_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-[6px] border border-[var(--border-default)] text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <span>Grafana</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {isAdmin && (
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={() => setConfirmCleanupOpen(true)}
              >
                Run Reservation Reaper
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={isFetching}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => refetch()}
            >
              Check Now
            </Button>
          </div>
        }
      />

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between gap-4">
          <div className="text-[13px] text-[var(--text-secondary)]">
            {error instanceof Error ? error.message : "Administrator role required to inspect infrastructure probes."}
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Health probe failed"}
          onRetry={() => refetch()}
        />
      ) : isLoading || !healthSummary ? (
        <Skeleton className="h-72 w-full" />
      ) : (
        <>
          {/* Live Service Probes */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
            {healthSummary.services.map((svc) => (
              <div
                key={svc.name}
                className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 shadow-[var(--shadow-subtle)] space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                    {svc.name}
                  </span>
                  <StatusBadge status={svc.status} />
                </div>
                <div className="text-[11px] text-[var(--text-secondary)]">{svc.detail}</div>
                <div className="text-[11px] font-mono text-[var(--text-muted)]">
                  {svc.latency_ms !== null ? `Probe latency: ${svc.latency_ms} ms` : svc.status}
                </div>
              </div>
            ))}
          </div>

          {/* Operational Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <MetricCard label="Total Orders" value={healthSummary.metrics.total_orders} />
            <MetricCard
              label="Dispatched"
              value={healthSummary.metrics.dispatched_orders}
              tone="success"
            />
            <MetricCard
              label="Error / Failure Rate"
              value={`${healthSummary.metrics.error_rate_pct}%`}
              sublabel={`${healthSummary.metrics.error_orders} failed orders`}
              tone={healthSummary.metrics.error_rate_pct > 15 ? "error" : "default"}
            />
            <MetricCard label="Retried Orders" value={healthSummary.metrics.retried_orders} />
            <MetricCard
              label="Outbox Pending"
              value={healthSummary.metrics.pending_outbox}
              tone={healthSummary.metrics.pending_outbox > 0 ? "warning" : "default"}
            />
          </div>

          {/* Interactive Order Execution Relationship Inspector */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SectionHeader
                title="Order Execution Relationship Inspector"
                description="Trace a single Order across state transitions, correlation IDs, outbox events, and agent logs."
              />
              <div className="w-64">
                <SearchField
                  value={inspectInput}
                  onChange={setInspectInput}
                  onSubmit={() => {
                    if (inspectInput.trim()) setInspectedOrderId(inspectInput.trim().toUpperCase());
                  }}
                  placeholder="Trace order ID (ORD-...)"
                />
              </div>
            </div>

            {inspectedOrder ? (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-[12px]">
                <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)] space-y-1.5">
                  <div className="font-semibold text-[var(--text-primary)] flex items-center justify-between">
                    <span className="font-mono">{inspectedOrder.order_id}</span>
                    <StatusBadge status={inspectedOrder.status} />
                  </div>
                  <div>Customer: <span className="font-mono">{inspectedOrder.customer_id}</span></div>
                  <div>Retries: <span className="font-mono">{inspectedOrder.retry_count ?? 0}</span></div>
                  <div>Items: <span className="font-mono">{inspectedOrder.items.map((i) => `${i.sku}×${i.quantity}`).join(", ")}</span></div>
                </div>
                <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)] space-y-1.5">
                  <div className="font-semibold text-[var(--text-primary)]">
                    State Transitions ({inspectedOrder.events?.length ?? 0})
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(inspectedOrder.events || []).map((e) => (
                      <StatusBadge key={e.id} status={e.to_status} />
                    ))}
                  </div>
                </div>
                <div className="p-3.5 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)] space-y-1.5">
                  <div className="font-semibold text-[var(--text-primary)]">
                    Correlated Audit &amp; Outbox Events ({inspectedAudit?.total ?? 0})
                  </div>
                  {(inspectedAudit?.items || []).slice(0, 3).map((a) => (
                    <div key={a.id} className="font-mono text-[11px] truncate text-[var(--text-secondary)]">
                      {a.event_type} · {a.correlation_id} → {a.to_status}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="text-[12px] text-[var(--text-secondary)]">
                Enter an Order ID above to trace its cross-table operational links.
              </div>
            )}
          </div>

          {/* Persisted Execution Run Summaries */}
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-3">
            <SectionHeader
              title="Recent Database Order Runs"
              description="Latest persisted fulfillment runs verified in the primary database."
            />
            {runLogs.length === 0 ? (
              <EmptyState title="No runs recorded yet" icon={<Activity className="w-6 h-6" />} />
            ) : (
              <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
                {runLogs.map((r) => (
                  <div
                    key={r.order_id}
                    className="p-3 flex flex-wrap items-center justify-between gap-3 text-[12px]"
                  >
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => onViewOrder(r.order_id)}
                        className="font-mono font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                      >
                        {r.order_id}
                      </button>
                      <StatusBadge status={r.status} />
                      <span className="font-mono text-[var(--text-secondary)]">
                        {r.customer_id}
                      </span>
                    </div>
                    <div className="flex items-center gap-4 font-mono tabular-nums text-[var(--text-secondary)]">
                      <span>${Number(r.total_amount || 0).toFixed(2)}</span>
                      <span>Risk {r.fraud_score}/100</span>
                      <span className="text-[var(--text-muted)]">
                        {r.created_at ? new Date(r.created_at).toLocaleString() : "—"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirmCleanupOpen}
        onClose={() => setConfirmCleanupOpen(false)}
        onConfirm={() => cleanupMutation.mutate()}
        title="Release Expired Reservations"
        message="Scans inventory_reservations for expired RESERVED holds, atomically restores available stock, and transitions abandoned orders to FAILED."
        confirmLabel="Execute Reaper Pass"
        loading={cleanupMutation.isPending}
      />
    </div>
  );
};
