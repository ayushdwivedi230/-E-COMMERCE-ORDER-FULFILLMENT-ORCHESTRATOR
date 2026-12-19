import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckCircle2,
  History,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import {
  ApiError,
  fetchAuditEvents,
  fetchCustomerMemory,
  fetchDashboardAnalytics,
  fetchHeldOrders,
  overrideHeldOrder,
  rejectHeldOrder,
} from "../api";
import { queryKeys } from "../api/queryClient";
import { FraudProtectionIllustration } from "../components/illustrations/LogisticsIllustrations";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  SearchField,
  SectionHeader,
  Skeleton,
  StatusBadge,
  Tabs,
  useToast,
} from "../components/ui";

interface FraudReviewPageProps {
  onViewOrderDetails?: (orderId: string) => void;
  onRefreshMetrics?: () => void;
  onRequireAuth?: () => void;
}

export const FraudReviewPage: React.FC<FraudReviewPageProps> = ({
  onViewOrderDetails,
  onRefreshMetrics,
  onRequireAuth,
}) => {
  const { pushToast } = useToast();
  const qc = useQueryClient();

  const [tab, setTab] = useState<"pending" | "history">("pending");
  const [queueFilter, setQueueFilter] = useState("");
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [auditorNotes, setAuditorNotes] = useState("");
  const [confirmRejectOpen, setConfirmRejectOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const {
    data: rawHeld = [],
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.heldOrders,
    queryFn: ({ signal }) => fetchHeldOrders(signal),
    refetchInterval: 20_000,
  });

  // Focus Fraud Review queue on fraud-escalated holds (HELD / HELD_FOR_REVIEW)
  const fraudQueue = useMemo(() => {
    const q = queueFilter.trim().toLowerCase();
    return rawHeld
      .filter((o) => o.status === "HELD" || o.status === "HELD_FOR_REVIEW")
      .filter(
        (o) =>
          !q ||
          o.order_id.toLowerCase().includes(q) ||
          o.customer_id.toLowerCase().includes(q) ||
          (o.customer_name || "").toLowerCase().includes(q),
      );
  }, [rawHeld, queueFilter]);

  const effectiveSelectedId = useMemo(() => {
    if (selectedOrderId && fraudQueue.some((o) => o.order_id === selectedOrderId)) {
      return selectedOrderId;
    }
    return fraudQueue.length > 0 ? fraudQueue[0].order_id : null;
  }, [fraudQueue, selectedOrderId]);

  const selectedOrder =
    fraudQueue.find((o) => o.order_id === effectiveSelectedId) || null;

  const { data: customerStats } = useQuery({
    queryKey: queryKeys.customerMemory(selectedOrder?.customer_id || "__none__"),
    queryFn: ({ signal }) => fetchCustomerMemory(selectedOrder!.customer_id, signal),
    enabled: Boolean(selectedOrder?.customer_id),
    staleTime: 30_000,
  });

  const { data: reviewHistory, isLoading: historyLoading } = useQuery({
    queryKey: queryKeys.auditEvents({ tab: "fraud-history" }),
    queryFn: ({ signal }) =>
      fetchAuditEvents({ event_type: "ORDER_STATE", limit: 30, signal }),
    enabled: tab === "history",
  });

  const { data: riskAnalytics } = useQuery({
    queryKey: queryKeys.dashboardAnalytics,
    queryFn: ({ signal }) => fetchDashboardAnalytics(signal),
    staleTime: 30_000,
  });

  const fraudDecisionEvents = useMemo(() => {
    if (!reviewHistory?.items) return [];
    return reviewHistory.items.filter(
      (ev) =>
        ev.from_status === "HELD" ||
        ev.from_status === "HELD_FOR_REVIEW" ||
        ev.to_status === "REJECTED_FRAUD" ||
        ev.to_status === "HELD",
    );
  }, [reviewHistory]);

  const invalidateAfterDecision = async () => {
    await qc.invalidateQueries({ queryKey: queryKeys.heldOrders });
    await qc.invalidateQueries({ queryKey: ["orders"] });
    await qc.invalidateQueries({ queryKey: ["audit"] });
    await qc.invalidateQueries({ queryKey: queryKeys.notifications });
    if (onRefreshMetrics) onRefreshMetrics();
  };

  const approveMutation = useMutation({
    mutationFn: (orderId: string) =>
      overrideHeldOrder(orderId, auditorNotes.trim() || "Auditor manual verification passed"),
    onSuccess: async (_, orderId) => {
      const msg = `Order ${orderId} approved. Resumed pipeline: pricing applied & carrier tracking generated.`;
      setStatusMessage({ type: "success", text: msg });
      setAuditorNotes("");
      pushToast("success", `Approved ${orderId}`, "Stock re-reserved and order dispatched.");
      await invalidateAfterDecision();
    },
    onError: async (err: unknown) => {
      const isConflict = err instanceof ApiError && (err.status === 409 || err.status === 404);
      const msg = isConflict
        ? "Concurrent review conflict: another auditor already processed this order. Queue refreshed."
        : err instanceof Error
          ? err.message
          : "Failed to approve held order";
      setStatusMessage({ type: "error", text: msg });
      pushToast("error", isConflict ? "Concurrent Modification" : "Approval Failed", msg);
      if (isConflict) await refetch();
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (orderId: string) =>
      rejectHeldOrder(
        orderId,
        auditorNotes.trim() || "Rejected by fraud compliance auditor",
      ),
    onSuccess: async (_, orderId) => {
      setConfirmRejectOpen(false);
      const msg = `Order ${orderId} permanently rejected. Inventory reservation released.`;
      setStatusMessage({ type: "success", text: msg });
      setAuditorNotes("");
      pushToast("info", `Rejected ${orderId}`, "Order cancelled and reservations released.");
      await invalidateAfterDecision();
    },
    onError: async (err: unknown) => {
      setConfirmRejectOpen(false);
      const isConflict = err instanceof ApiError && (err.status === 409 || err.status === 404);
      const msg = isConflict
        ? "Concurrent review conflict: order state changed before rejection completed."
        : err instanceof Error
          ? err.message
          : "Failed to reject held order";
      setStatusMessage({ type: "error", text: msg });
      pushToast("error", "Rejection Failed", msg);
      if (isConflict) await refetch();
    },
  });

  const activeReview =
    selectedOrder && selectedOrder.fraud_reviews.length > 0
      ? selectedOrder.fraud_reviews[0]
      : null;

  const isAuthError =
    error instanceof ApiError
      ? error.status === 401 || error.status === 403
      : error instanceof Error &&
      (error.message.toLowerCase().includes("authentication") ||
        error.message.toLowerCase().includes("access denied"));

  const isBusy = approveMutation.isPending || rejectMutation.isPending;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Fraud Escalation Console"
        description="Evaluate deterministic fraud risk flags alongside non-authoritative AI summaries, inspect customer history, and commit auditable compliance decisions."
        meta={
          <Badge tone={fraudQueue.length > 0 ? "error" : "success"} mono>
            {fraudQueue.length} HELD
          </Badge>
        }
        actions={
          <div className="flex items-center gap-2">
            <Tabs
              value={tab}
              onChange={(v) => setTab(v as "pending" | "history")}
              items={[
                { id: "pending", label: `Pending (${fraudQueue.length})` },
                { id: "history", label: "Review History" },
              ]}
            />
            <Button
              variant="secondary"
              size="sm"
              loading={isFetching}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => refetch()}
            >
              Refresh
            </Button>
          </div>
        }
      />

      {statusMessage && (
        <div
          className={`px-4 py-3 rounded-[6px] border text-[13px] flex items-center justify-between ${statusMessage.type === "success"
              ? "bg-[var(--status-success-bg)] border-[var(--status-success-border)] text-[var(--status-success)]"
              : "bg-[var(--status-error-bg)] border-[var(--status-error-border)] text-[var(--status-error)]"
            }`}
        >
          <span>{statusMessage.text}</span>
        </div>
      )}

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Fraud Auditor or Admin Access Required
            </div>
            <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
              {error instanceof Error ? error.message : "Protected compliance endpoint"}
            </p>
          </div>
          {onRequireAuth && (
            <Button variant="primary" size="sm" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : tab === "history" ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-4">
          <SectionHeader
            title="Immutable Fraud & Escalation Audit Trail"
            description="Persisted state transitions involving HELD, FRAUD_CHECKED overrides, and REJECTED_FRAUD closures."
          />
          {historyLoading ? (
            <Skeleton className="h-56 w-full" />
          ) : fraudDecisionEvents.length === 0 ? (
            <EmptyState
              title="No historical fraud decisions recorded"
              icon={<History className="w-6 h-6" />}
            />
          ) : (
            <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
              {fraudDecisionEvents.map((ev) => (
                <div
                  key={ev.id}
                  className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-[13px]"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => onViewOrderDetails && onViewOrderDetails(ev.entity_id)}
                        className="font-mono font-semibold text-[var(--accent-primary)] hover:underline cursor-pointer"
                      >
                        {ev.entity_id}
                      </button>
                      {ev.from_status && (
                        <span className="font-mono text-[11px] text-[var(--text-muted)]">
                          {ev.from_status} →
                        </span>
                      )}
                      <StatusBadge status={ev.to_status} />
                      <span className="text-[12px] font-medium text-[var(--text-primary)]">
                        {ev.actor}
                      </span>
                    </div>
                    {ev.reason && (
                      <p className="text-[12px] text-[var(--text-secondary)]">{ev.reason}</p>
                    )}
                  </div>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {ev.timestamp ? new Date(ev.timestamp).toLocaleString() : "—"}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : error ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load fraud queue"}
          onRetry={() => refetch()}
        />
      ) : isLoading ? (
        <Skeleton className="h-64 w-full" />
      ) : fraudQueue.length === 0 && !queueFilter ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-10 text-center space-y-3 shadow-[var(--shadow-card)]">
          <FraudProtectionIllustration className="w-20 h-20 mx-auto" />
          <div className="text-[15px] font-semibold text-[var(--text-primary)]">
            Escalation Queue Is Clear
          </div>
          <p className="text-[13px] text-[var(--text-secondary)] max-w-md mx-auto">
            Zero orders currently exceed deterministic fraud risk thresholds.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {riskAnalytics && (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 shadow-[var(--shadow-subtle)] grid grid-cols-2 sm:grid-cols-4 gap-3 items-center">
              <div className="flex items-center gap-3">
                <FraudProtectionIllustration className="w-11 h-11 shrink-0" />
                <div>
                  <div className="text-[11px] font-semibold uppercase text-[var(--text-muted)]">
                    Evaluated Orders
                  </div>
                  <div className="text-[18px] font-mono font-semibold tabular-nums">
                    {riskAnalytics.fraud_stats.total_evaluated}
                  </div>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)] uppercase">Escalation Rate</div>
                <div className="text-[18px] font-mono font-semibold text-amber-600 tabular-nums">
                  {riskAnalytics.fraud_stats.escalation_rate}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)] uppercase">High / Med / Low</div>
                <div className="text-[13px] font-mono font-semibold tabular-nums mt-0.5">
                  <span className="text-red-600">{riskAnalytics.fraud_stats.high_risk_count}H</span>
                  {" · "}
                  <span className="text-amber-600">{riskAnalytics.fraud_stats.medium_risk_count}M</span>
                  {" · "}
                  <span className="text-emerald-600">{riskAnalytics.fraud_stats.low_risk_count}L</span>
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)] uppercase">Mean Fraud Score</div>
                <div className="text-[18px] font-mono font-semibold tabular-nums">
                  {riskAnalytics.fraud_stats.average_fraud_score} / 100
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Queue Panel */}
            <div className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] overflow-hidden shadow-[var(--shadow-subtle)]">
              <div className="p-3 border-b border-[var(--border-default)] bg-[var(--bg-hover)] space-y-2">
                <div className="text-[12px] font-semibold text-[var(--text-secondary)] flex items-center justify-between">
                  <span>Held Orders Queue ({fraudQueue.length})</span>
                </div>
                <SearchField
                  value={queueFilter}
                  onChange={setQueueFilter}
                  onSubmit={() => { }}
                  placeholder="Filter by order or customer..."
                />
              </div>

              {fraudQueue.length === 0 ? (
                <div className="p-5 text-center text-[12px] text-[var(--text-secondary)]">
                  No queued holds match &ldquo;{queueFilter}&rdquo;.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-default)] max-h-[600px] overflow-y-auto">
                  {fraudQueue.map((order) => {
                    const isSelected = order.order_id === effectiveSelectedId;
                    return (
                      <button
                        key={order.order_id}
                        type="button"
                        onClick={() => setSelectedOrderId(order.order_id)}
                        className={`w-full text-left p-3.5 transition-colors cursor-pointer ${isSelected
                            ? "bg-[var(--accent-tint)] border-l-2 border-l-[var(--accent-primary)]"
                            : "hover:bg-[var(--bg-hover)]"
                          }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[12px] font-semibold text-[var(--text-primary)]">
                            {order.order_id}
                          </span>
                          <Badge tone="error" mono>
                            {order.fraud_score}/100
                          </Badge>
                        </div>
                        <div className="flex items-center justify-between text-[13px] font-medium text-[var(--text-primary)] mt-1">
                          <span className="truncate">{order.customer_name || order.customer_id}</span>
                          <span className="font-mono text-[12px] tabular-nums">
                            ${Number(order.total_amount || 0).toFixed(2)}
                          </span>
                        </div>
                        <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5">
                          {order.hold_reason || "Escalated for compliance review"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Center / Right Evidence & Decision Console */}
            <div className="lg:col-span-8">
              {selectedOrder ? (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border-default)]">
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-[16px] font-semibold font-mono text-[var(--text-primary)]">
                          {selectedOrder.order_id}
                        </h2>
                        <StatusBadge status={selectedOrder.status} />
                      </div>
                      <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                        Customer: {selectedOrder.customer_name || "Unknown"} ({selectedOrder.customer_id}) · Value{" "}
                        <span className="font-mono font-semibold text-[var(--text-primary)]">
                          ${Number(selectedOrder.total_amount || 0).toFixed(2)}
                        </span>
                      </div>
                    </div>
                    {onViewOrderDetails && (
                      <Button
                        size="sm"
                        variant="secondary"
                        rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                        onClick={() => onViewOrderDetails(selectedOrder.order_id)}
                      >
                        View Order Details
                      </Button>
                    )}
                  </div>

                  {/* Risk Metrics Strip */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="border border-[var(--border-default)] rounded-[6px] p-3">
                      <div className="text-[11px] font-medium text-[var(--text-muted)] uppercase">
                        Deterministic Score
                      </div>
                      <div className="text-[22px] font-semibold font-mono tabular-nums text-[var(--status-error)] mt-1">
                        {selectedOrder.fraud_score} / 100
                      </div>
                    </div>
                    <div className="border border-[var(--border-default)] rounded-[6px] p-3">
                      <div className="text-[11px] font-medium text-[var(--text-muted)] uppercase">
                        Rule Tier
                      </div>
                      <div className="text-[14px] font-semibold text-[var(--text-primary)] mt-1.5">
                        {activeReview?.risk_level || "HIGH"} — Held for Review
                      </div>
                    </div>
                    <div className="border border-[var(--border-default)] rounded-[6px] p-3">
                      <div className="text-[11px] font-medium text-[var(--text-muted)] uppercase">
                        Customer Chargebacks / Risk
                      </div>
                      <div className="text-[22px] font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-1">
                        {customerStats ? `${customerStats.suspicious_orders} / ${customerStats.total_orders}` : "—"}
                      </div>
                    </div>
                  </div>

                  {/* Authoritative Deterministic Evidence vs Non-Authoritative AI Summary */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="border border-[var(--status-error-border)] bg-[var(--status-error-bg)] rounded-[6px] p-3.5 text-[13px]">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--status-error)]">
                          <ShieldAlert className="w-4 h-4" />
                          Deterministic Risk Evidence
                        </span>
                        <Badge tone="error" mono>
                          AUTHORITATIVE
                        </Badge>
                      </div>
                      <p className="text-[var(--text-primary)] text-[12px] leading-relaxed">
                        {selectedOrder.hold_reason || "Fraud risk threshold exceeded."}
                      </p>
                    </div>

                    <div className="border border-[var(--border-default)] bg-[var(--bg-hover)] rounded-[6px] p-3.5 text-[13px]">
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-primary)]">
                          <Sparkles className="w-4 h-4 text-[var(--accent-primary)]" />
                          AI-Assisted Context Summary
                        </span>
                        <Badge tone="neutral" mono>
                          ADVISORY ONLY
                        </Badge>
                      </div>
                      <p className="text-[var(--text-secondary)] text-[12px] leading-relaxed">
                        {activeReview?.ai_explanation ||
                          "No supplemental AI narrative attached to this hold. Rely on deterministic factors and customer history above."}
                      </p>
                    </div>
                  </div>

                  {/* Prior Order History */}
                  {customerStats && customerStats.prior_orders.length > 0 && (
                    <div>
                      <SectionHeader title="Customer Historical Context" className="mb-2" />
                      <div className="border border-[var(--border-default)] rounded-[6px] overflow-hidden">
                        <table className="w-full text-left border-collapse text-[12px]">
                          <thead>
                            <tr className="border-b border-[var(--border-default)] bg-[var(--bg-hover)] text-[var(--text-secondary)]">
                              <th className="py-2 px-3">Prior Order</th>
                              <th className="py-2 px-3">Status</th>
                              <th className="py-2 px-3 text-right">Amount</th>
                              <th className="py-2 px-3">Notes</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[var(--border-default)]">
                            {customerStats.prior_orders.slice(0, 5).map((po) => (
                              <tr key={po.id}>
                                <td className="py-2 px-3 font-mono">{po.order_id}</td>
                                <td className="py-2 px-3">
                                  <StatusBadge status={po.status} />
                                </td>
                                <td className="py-2 px-3 text-right font-mono tabular-nums">
                                  ${Number(po.amount || 0).toFixed(2)}
                                </td>
                                <td className="py-2 px-3 text-[var(--text-secondary)] truncate max-w-xs">
                                  {po.notes || "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* Decision Controls */}
                  <div className="pt-4 border-t border-[var(--border-default)] space-y-3">
                    <Input
                      label="Auditor Decision Rationale (Persisted to order_events & FraudReview)"
                      value={auditorNotes}
                      onChange={(e) => setAuditorNotes(e.target.value)}
                      placeholder="Identity verified via phone confirmation; payment approved."
                    />
                    <div className="flex flex-col sm:flex-row gap-2.5">
                      <Button
                        variant="primary"
                        loading={approveMutation.isPending}
                        disabled={isBusy}
                        leftIcon={<CheckCircle2 className="w-4 h-4" />}
                        onClick={() => approveMutation.mutate(selectedOrder.order_id)}
                        className="flex-1"
                      >
                        Approve & Resume Fulfillment
                      </Button>
                      <Button
                        variant="danger"
                        loading={rejectMutation.isPending}
                        disabled={isBusy}
                        leftIcon={<XCircle className="w-4 h-4" />}
                        onClick={() => setConfirmRejectOpen(true)}
                        className="flex-1"
                      >
                        Permanently Reject Order
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <EmptyState
                  title="Select a held order"
                  description="Choose an order from the queue to inspect evidence."
                />
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmRejectOpen}
        onClose={() => setConfirmRejectOpen(false)}
        onConfirm={() => {
          if (effectiveSelectedId) rejectMutation.mutate(effectiveSelectedId);
        }}
        title={`Reject Order ${effectiveSelectedId || ""}`}
        message="This transitions the order to REJECTED_FRAUD, keeps inventory reservations released, and records an outbox cancellation notice."
        confirmLabel="Reject Permanently"
        danger
        loading={rejectMutation.isPending}
      />
    </div>
  );
};
