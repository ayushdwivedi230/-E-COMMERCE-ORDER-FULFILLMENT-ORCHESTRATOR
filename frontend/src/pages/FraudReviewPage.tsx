import React, { useCallback, useEffect, useState } from "react";
import { ArrowRight, CheckCircle2, RefreshCw, ShieldAlert, XCircle } from "lucide-react";
import {
  fetchCustomerMemory,
  fetchHeldOrders,
  overrideHeldOrder,
  rejectHeldOrder,
} from "../api";
import type { CustomerHistoryStats, HeldOrder } from "../types";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  SectionHeader,
  Skeleton,
  StatusBadge,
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
  const [heldOrders, setHeldOrders] = useState<HeldOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [customerStats, setCustomerStats] = useState<CustomerHistoryStats | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);
  const [auditorNotes, setAuditorNotes] = useState<string>("");
  const [confirmRejectOpen, setConfirmRejectOpen] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchHeldOrders();
      setHeldOrders(data);
      setSelectedOrderId((prev) => {
        if (prev && data.some((o) => o.order_id === prev)) return prev;
        return data.length > 0 ? data[0].order_id : null;
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load fraud review queue");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchHeldOrders()
      .then((data) => {
        if (cancelled) return;
        setHeldOrders(data);
        setSelectedOrderId((prev) => {
          if (prev && data.some((o) => o.order_id === prev)) return prev;
          return data.length > 0 ? data[0].order_id : null;
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load fraud review queue");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedOrder = heldOrders.find((o) => o.order_id === selectedOrderId) || null;
  const selectedCustomerId = selectedOrder?.customer_id;

  useEffect(() => {
    if (!selectedCustomerId) return;
    let cancelled = false;
    fetchCustomerMemory(selectedCustomerId)
      .then((stats) => {
        if (!cancelled) setCustomerStats(stats);
      })
      .catch(() => {
        if (!cancelled) setCustomerStats(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedCustomerId]);

  const handleApprove = async () => {
    if (!selectedOrderId) return;
    setActionLoading(true);
    setStatusMessage(null);
    try {
      await overrideHeldOrder(selectedOrderId, auditorNotes || "Auditor manual verification passed");
      const msg = `Order ${selectedOrderId} approved. Resumed pipeline: pricing applied & carrier tracking generated.`;
      setStatusMessage({ type: "success", text: msg });
      pushToast("success", `Approved ${selectedOrderId}`, "Stock re-reserved and order dispatched.");
      setAuditorNotes("");
      await loadQueue();
      if (onRefreshMetrics) onRefreshMetrics();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to approve held order";
      setStatusMessage({ type: "error", text: msg });
      pushToast("error", "Approval Failed", msg);
    } finally {
      setActionLoading(false);
    }
  };

  const handleConfirmReject = async () => {
    if (!selectedOrderId) return;
    setActionLoading(true);
    setStatusMessage(null);
    try {
      await rejectHeldOrder(selectedOrderId, auditorNotes || "Rejected by fraud compliance auditor");
      const msg = `Order ${selectedOrderId} permanently rejected. Inventory reservation released.`;
      setStatusMessage({ type: "success", text: msg });
      pushToast("info", `Rejected ${selectedOrderId}`, "Order cancelled and reservations released.");
      setAuditorNotes("");
      setConfirmRejectOpen(false);
      await loadQueue();
      if (onRefreshMetrics) onRefreshMetrics();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to reject held order";
      setStatusMessage({ type: "error", text: msg });
      pushToast("error", "Rejection Failed", msg);
    } finally {
      setActionLoading(false);
    }
  };

  const activeReview =
    selectedOrder && selectedOrder.fraud_reviews.length > 0
      ? selectedOrder.fraud_reviews[0]
      : null;

  const isAuthError =
    error &&
    (error.toLowerCase().includes("authentication") ||
      error.toLowerCase().includes("not authorized"));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Fraud Escalation Review"
        description="Inspect high-risk orders where deterministic screening released inventory reservations pending auditor clearance."
        meta={
          <Badge tone={heldOrders.length > 0 ? "error" : "success"} mono>
            {heldOrders.length} HELD
          </Badge>
        }
        actions={
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={loadQueue}
          >
            Refresh Queue
          </Button>
        }
      />

      {statusMessage && (
        <div
          className={`px-4 py-3 rounded-[6px] border text-[13px] flex items-center justify-between ${
            statusMessage.type === "success"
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
            <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">{error}</p>
          </div>
          {onRequireAuth && (
            <Button variant="primary" size="sm" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error ? (
        <ErrorState message={error} onRetry={loadQueue} />
      ) : loading && heldOrders.length === 0 ? (
        <Skeleton className="h-64 w-full" />
      ) : heldOrders.length === 0 ? (
        <EmptyState
          title="Escalation queue is clear"
          description="No orders are currently held for fraud review."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Queue List */}
          <div className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] overflow-hidden shadow-[var(--shadow-subtle)]">
            <div className="px-4 py-3 border-b border-[var(--border-default)] bg-[var(--bg-hover)] text-[12px] font-semibold text-[var(--text-secondary)]">
              Held Orders ({heldOrders.length})
            </div>
            <div className="divide-y divide-[var(--border-default)]">
              {heldOrders.map((order) => {
                const isSelected = order.order_id === selectedOrderId;
                return (
                  <button
                    key={order.order_id}
                    type="button"
                    onClick={() => setSelectedOrderId(order.order_id)}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                      isSelected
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
                    <div className="text-[13px] font-medium text-[var(--text-primary)] mt-1">
                      {order.customer_name || order.customer_id}
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)] truncate mt-0.5">
                      {order.hold_reason || "Escalated for compliance review"}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Audit Console */}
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
                      Customer: {selectedOrder.customer_name || "Unknown"} ({selectedOrder.customer_id})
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

                {/* Risk Metrics Row */}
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
                      Risk Tier & Action
                    </div>
                    <div className="text-[14px] font-semibold text-[var(--text-primary)] mt-1.5">
                      {activeReview?.risk_level || "HIGH"} — Escalated
                    </div>
                  </div>
                  <div className="border border-[var(--border-default)] rounded-[6px] p-3">
                    <div className="text-[11px] font-medium text-[var(--text-muted)] uppercase">
                      Prior Suspicious Orders
                    </div>
                    <div className="text-[22px] font-semibold font-mono tabular-nums text-[var(--text-primary)] mt-1">
                      {customerStats ? customerStats.suspicious_orders : "—"}
                    </div>
                  </div>
                </div>

                {/* Trigger & Bounded LLM Summary */}
                <div className="space-y-3">
                  <div className="border border-[var(--status-error-border)] bg-[var(--status-error-bg)] rounded-[6px] p-3.5 text-[13px]">
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--status-error)] mb-1">
                      <ShieldAlert className="w-4 h-4" />
                      Escalation Trigger
                    </div>
                    <p className="text-[var(--text-primary)]">
                      {selectedOrder.hold_reason || "Fraud risk threshold exceeded."}
                    </p>
                  </div>

                  {activeReview?.ai_explanation && (
                    <div className="border border-[var(--border-default)] bg-[var(--bg-hover)] rounded-[6px] p-3.5 text-[13px]">
                      <SectionHeader title="Auditor Risk Summary" className="mb-1" />
                      <p className="text-[var(--text-secondary)]">{activeReview.ai_explanation}</p>
                    </div>
                  )}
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
                    label="Auditor Decision Rationale"
                    value={auditorNotes}
                    onChange={(e) => setAuditorNotes(e.target.value)}
                    placeholder="Identity verified via phone confirmation; payment approved."
                  />
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <Button
                      variant="primary"
                      loading={actionLoading}
                      leftIcon={<CheckCircle2 className="w-4 h-4" />}
                      onClick={handleApprove}
                      className="flex-1"
                    >
                      Approve & Resume Fulfillment
                    </Button>
                    <Button
                      variant="danger"
                      loading={actionLoading}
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
              <EmptyState title="Select a held order" description="Choose an order from the queue to inspect." />
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmRejectOpen}
        onClose={() => setConfirmRejectOpen(false)}
        onConfirm={handleConfirmReject}
        title={`Reject Order ${selectedOrderId || ""}`}
        message="This transitions the order to REJECTED_FRAUD, keeps inventory reservations released, and records an outbox cancellation notice."
        confirmLabel="Reject Permanently"
        danger
        loading={actionLoading}
      />
    </div>
  );
};
