import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, RefreshCw, RotateCcw, WifiOff, XCircle } from "lucide-react";
import { ApiError, cancelOrder, fetchAuthCapabilities, fetchOrderDetails, retryOrder } from "../api";
import { queryKeys } from "../api/queryClient";
import { FulfillmentCanvas } from "../components/FulfillmentCanvas";
import { DeliveryTruckIllustration } from "../components/illustrations/LogisticsIllustrations";
import { CustomerTracking } from "./CustomerTracking";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  PageHeader,
  SearchField,
  SectionHeader,
  Skeleton,
  StatusBadge,
  useToast,
} from "../components/ui";

interface OrderDetailsPageProps {
  orderId: string | null;
  userRole?: string | null;
  onSelectOrder: (orderId: string) => void;
  onBack: () => void;
  onRequireAuth?: () => void;
}

const TERMINAL_OR_HOLD_STATES = new Set([
  "DISPATCHED",
  "FAILED_VALIDATION",
  "OUT_OF_STOCK",
  "DEAD_LETTER",
  "FAILED",
  "CANCELLED",
  "REJECTED_FRAUD",
  "HELD",
  "HELD_FOR_REVIEW",
]);

const CANCELLABLE_STATES = new Set([
  "RECEIVED",
  "VALIDATED",
  "RESERVED",
  "FRAUD_CHECKED",
  "PRICED",
  "RETRYING",
  "HELD",
  "HELD_FOR_REVIEW",
  "OUT_OF_STOCK",
]);

export const OrderDetailsPage: React.FC<OrderDetailsPageProps> = ({
  orderId,
  userRole,
  onSelectOrder,
  onBack,
  onRequireAuth,
}) => {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const [lookupInput, setLookupInput] = useState("");
  const [cancelOpen, setCancelOpen] = useState(false);

  const isStaff = userRole === "admin" || userRole === "fraud_auditor";
  const isAdmin = userRole === "admin";
  const { data: capabilities } = useQuery({
    queryKey: queryKeys.capabilities,
    queryFn: fetchAuthCapabilities,
    enabled: isAdmin,
  });

  const {
    data: details,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    queryKey: queryKeys.orderDetails(orderId || "__none__"),
    queryFn: ({ signal }) => fetchOrderDetails(orderId!, signal),
    enabled: Boolean(orderId),
    refetchInterval: (query) => {
      const st = query.state.data?.status;
      if (st && TERMINAL_OR_HOLD_STATES.has(st)) return false;
      return st ? 1500 : false;
    },
  });

  const retryMutation = useMutation({
    mutationFn: () => retryOrder(orderId!),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: queryKeys.orderDetails(orderId!) });
      await qc.invalidateQueries({ queryKey: ["orders"] });
      pushToast("info", "Retry Dispatched", res.message);
    },
    onError: (err: unknown) => {
      pushToast("error", "Retry Rejected", err instanceof Error ? err.message : "Could not retry order");
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => cancelOrder(orderId!, "Cancelled via Order Details console."),
    onSuccess: async (res) => {
      setCancelOpen(false);
      await qc.invalidateQueries({ queryKey: queryKeys.orderDetails(orderId!) });
      await qc.invalidateQueries({ queryKey: ["orders"] });
      await qc.invalidateQueries({ queryKey: ["products"] });
      pushToast("success", "Order Cancelled", res.message);
    },
    onError: (err: unknown) => {
      setCancelOpen(false);
      pushToast("error", "Cancellation Blocked", err instanceof Error ? err.message : "Failed to cancel");
    },
  });

  if (!orderId) {
    return (
      <div className="space-y-5 animate-page-enter">
        <PageHeader
          title="Fulfillment Tracking & Order Details"
          description="Enter an Order ID to inspect its interactive stage workflow canvas, line items, shipment details, and event timeline."
        />
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-6 max-w-lg space-y-3 shadow-[var(--shadow-card)]">
          <div className="text-[14px] font-semibold text-[var(--text-primary)]">
            Lookup Order by ID
          </div>
          <div className="flex gap-2">
            <SearchField
              value={lookupInput}
              onChange={setLookupInput}
              onSubmit={() => {
                if (lookupInput.trim()) onSelectOrder(lookupInput.trim().toUpperCase());
              }}
              placeholder="Enter ORD-XXXXXXXX..."
              className="flex-1"
            />
            <Button
              variant="primary"
              onClick={() => {
                if (lookupInput.trim()) onSelectOrder(lookupInput.trim().toUpperCase());
              }}
            >
              Inspect
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isAuthError =
    error instanceof ApiError
      ? error.status === 401 || error.status === 403
      : error instanceof Error &&
      (error.message.toLowerCase().includes("authentication") ||
        error.message.toLowerCase().includes("access denied"));

  const canRetry = isAdmin && capabilities?.async_order_processing && details?.status === "RETRYING";
  const canCancel =
    (isAdmin || userRole === "customer") &&
    details?.status &&
    CANCELLABLE_STATES.has(details.status);
  const isInFlight = details?.status ? !TERMINAL_OR_HOLD_STATES.has(details.status) : false;

  if (userRole === "customer" && details) {
    return <CustomerTracking order={details} refresh={() => void refetch()} refreshing={isFetching} onBack={onBack} />;
  }

  return (
    <div className="space-y-5 animate-page-enter">
      <PageHeader
        title={`Order ${orderId}`}
        description={
          details
            ? `Customer ${details.customer_id} · Payment ${details.payment_method} · Created ${new Date(details.created_at).toLocaleString()}`
            : "Loading persisted order state and visual orchestration graph"
        }
        meta={
          <div className="flex items-center gap-2">
            {details && <StatusBadge status={details.status} />}
            {isInFlight && (
              <Badge tone="info" mono>
                LIVE TRACKING
              </Badge>
            )}
          </div>
        }
        actions={
          <>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
              onClick={onBack}
            >
              Back to Orders
            </Button>
            {canRetry && (
              <Button
                variant="secondary"
                size="sm"
                loading={retryMutation.isPending}
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={() => retryMutation.mutate()}
              >
                Trigger Retry
              </Button>
            )}
            {canCancel && (
              <Button
                variant="danger"
                size="sm"
                leftIcon={<XCircle className="w-3.5 h-3.5" />}
                onClick={() => setCancelOpen(true)}
              >
                Cancel Order
              </Button>
            )}
            <Button
              variant="secondary"
              size="sm"
              loading={isFetching}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => refetch()}
            >
              Refresh
            </Button>
          </>
        }
      />

      {error && details && (
        <div className="px-4 py-2.5 rounded-[8px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[12px] text-[var(--status-warning)] flex items-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>
            Background refresh interrupted ({error instanceof Error ? error.message : "Retrying"}). Displaying last confirmed snapshot.
          </span>
        </div>
      )}

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-6 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Authentication Required
            </div>
            <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">
              {error instanceof Error ? error.message : "Sign in to inspect this order"}
            </p>
          </div>
          {onRequireAuth && (
            <Button variant="primary" size="sm" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      ) : error && !details ? (
        <ErrorState
          message={error instanceof Error ? error.message : "Failed to load order"}
          onRetry={() => refetch()}
        />
      ) : isLoading && !details ? (
        <Skeleton className="h-72 w-full" />
      ) : !details ? (
        <EmptyState title="Order not found" />
      ) : (
        <div className="space-y-5">
          {details.hold_reason && (
            <div className="border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] rounded-[8px] p-3.5 text-[13px] text-[var(--status-warning)]">
              {details.hold_reason}
            </div>
          )}

          {/* Interactive React Flow Workflow Canvas */}
          <FulfillmentCanvas orderDetails={details} isStaff={isStaff} heightClass="h-[340px]" />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Column */}
            <div className="lg:col-span-8 space-y-5">
              {/* Fulfillment State Timeline */}
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
                <SectionHeader
                  title="Fulfillment State Timeline"
                  description={
                    isStaff
                      ? "Immutable lifecycle transitions persisted in order_events."
                      : "Verified order fulfillment milestones."
                  }
                  className="mb-4"
                />
                {!details.events || details.events.length === 0 ? (
                  <EmptyState title="No state events recorded" />
                ) : (
                  <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[8px]">
                    {details.events.map((ev) => (
                      <div key={ev.id} className="p-3 flex items-start justify-between gap-4 text-[13px]">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            {ev.from_status && (
                              <>
                                <span className="font-mono text-[11px] text-[var(--text-muted)]">
                                  {ev.from_status}
                                </span>
                                <span className="text-[var(--text-muted)]">→</span>
                              </>
                            )}
                            <StatusBadge status={ev.to_status} />
                            <span className="text-[12px] font-medium text-[var(--text-primary)]">
                              {ev.actor}
                            </span>
                          </div>
                          {ev.reason && (
                            <p className="text-[12px] text-[var(--text-secondary)] mt-1">{ev.reason}</p>
                          )}
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)] shrink-0">
                          {new Date(ev.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Order Line Items */}
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
                <SectionHeader title="Order Line Items" className="mb-3" />
                <div className="border border-[var(--border-default)] rounded-[8px] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-[13px]">
                    <thead>
                      <tr className="border-b border-[var(--border-default)] bg-[var(--bg-hover)] text-[12px] font-medium text-[var(--text-secondary)]">
                        <th className="py-2.5 px-4">SKU</th>
                        <th className="py-2.5 px-4">Product</th>
                        <th className="py-2.5 px-4 text-right">Qty</th>
                        <th className="py-2.5 px-4 text-right">Unit Price</th>
                        <th className="py-2.5 px-4 text-right">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-default)]">
                      {details.items.map((item, idx) => (
                        <tr key={`${item.sku}-${idx}`}>
                          <td className="py-2.5 px-4 font-mono text-[12px] font-semibold">
                            {item.sku}
                          </td>
                          <td className="py-2.5 px-4">{item.name}</td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {item.quantity}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            ${Number(item.unit_price).toFixed(2)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold tabular-nums">
                            ${Number(item.total_price).toFixed(2)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {isStaff && (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)]">
                  <SectionHeader title="Agent Execution Logs" className="mb-3" />
                  {details.agent_logs.length === 0 ? (
                    <EmptyState title="No agent logs persisted" />
                  ) : (
                    <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[8px]">
                      {details.agent_logs.map((entry, idx) => (
                        <div key={`${entry.agent_name}-${idx}`} className="p-3 text-[13px]">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-[var(--text-primary)]">
                                {entry.agent_name}
                              </span>
                              <span className="font-mono text-[12px] text-[var(--text-secondary)]">
                                {entry.action}
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                                {entry.execution_time_ms} ms
                              </span>
                              <StatusBadge status={entry.status} />
                            </div>
                          </div>
                          <p className="text-[12px] text-[var(--text-secondary)] mt-1">{entry.message}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right Column */}
            <div className="lg:col-span-4 space-y-5">
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-3">
                <SectionHeader title="Financial Summary" />
                <div className="space-y-2 text-[13px]">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Subtotal</span>
                    <span className="font-mono tabular-nums">${Number(details.subtotal || 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Discount</span>
                    <span className="font-mono tabular-nums text-emerald-600">
                      -${Number(details.discount_amount || 0).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Tax</span>
                    <span className="font-mono tabular-nums">${Number(details.tax_amount || 0).toFixed(2)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Shipping</span>
                    <span className="font-mono tabular-nums">${Number(details.shipping_cost || 0).toFixed(2)}</span>
                  </div>
                  <div className="pt-2 border-t border-[var(--border-default)] flex justify-between font-semibold">
                    <span>Total Payable</span>
                    <span className="font-mono text-[15px] tabular-nums">
                      ${Number(details.total_amount || 0).toFixed(2)}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-3">
                <div className="flex items-center justify-between">
                  <SectionHeader title="Dispatch & Destination" />
                  <DeliveryTruckIllustration className="w-16 h-10 shrink-0" />
                </div>
                <div className="text-[12px] space-y-2">
                  <div>
                    <span className="text-[var(--text-muted)] block">Shipping Address</span>
                    <span className="text-[var(--text-primary)]">{details.shipping_address}</span>
                  </div>
                  {details.shipment ? (
                    <>
                      <div>
                        <span className="text-[var(--text-muted)] block">Dispatch Reference</span>
                        <span className="font-mono font-semibold text-[var(--accent-primary)]">
                          {details.shipment.tracking_id}
                        </span>
                      </div>
                      <div>
                        <span className="text-[var(--text-muted)] block">Carrier &amp; Method</span>
                        <span>
                          {details.shipment.carrier} ({details.shipment.shipping_method})
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="text-[var(--text-secondary)]">
                      Carrier assignment generated upon dispatch stage completion.
                    </div>
                  )}
                </div>
              </div>

              {isStaff && details.fraud_reviews.length > 0 && (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-2.5">
                  <SectionHeader title="Risk Assessment (Staff)" />
                  {details.fraud_reviews.map((fr, idx) => (
                    <div key={idx} className="text-[12px] space-y-1.5">
                      <div className="flex items-center justify-between">
                        <Badge tone={fr.fraud_score >= 70 ? "error" : "success"} mono>
                          Score {fr.fraud_score}/100 ({fr.risk_level})
                        </Badge>
                        <StatusBadge status={fr.decision} />
                      </div>
                      {fr.ai_explanation && (
                        <p className="text-[var(--text-secondary)]">{fr.ai_explanation}</p>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {details.notification_draft && (
                <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-2">
                  <SectionHeader title="Customer Notice" />
                  <div className="text-[12px] font-medium text-[var(--text-primary)]">
                    {details.notification_draft.subject}
                  </div>
                  <pre className="text-[11px] text-[var(--text-secondary)] whitespace-pre-wrap font-sans bg-[var(--bg-hover)] p-2.5 rounded-[6px] border border-[var(--border-default)]">
                    {details.notification_draft.body}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onConfirm={() => cancelMutation.mutate()}
        title={`Cancel Order ${orderId}`}
        message="Cancelling transitions this order to CANCELLED, releases any held inventory reservations idempotently, and queues an outbox cancellation notice."
        confirmLabel="Cancel Order"
        danger
        loading={cancelMutation.isPending}
      />
    </div>
  );
};
