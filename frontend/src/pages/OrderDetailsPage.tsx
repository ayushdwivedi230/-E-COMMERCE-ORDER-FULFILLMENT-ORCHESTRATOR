import React, { useCallback, useEffect, useState } from "react";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { fetchOrderDetails } from "../api";
import type { FullOrderDetails } from "../types";
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  SearchField,
  SectionHeader,
  Skeleton,
  StatusBadge,
} from "../components/ui";

interface OrderDetailsPageProps {
  orderId: string | null;
  onSelectOrder: (orderId: string) => void;
  onBack: () => void;
  onRequireAuth?: () => void;
}

export const OrderDetailsPage: React.FC<OrderDetailsPageProps> = ({
  orderId,
  onSelectOrder,
  onBack,
  onRequireAuth,
}) => {
  const [details, setDetails] = useState<FullOrderDetails | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [lookupInput, setLookupInput] = useState<string>("");

  const loadDetails = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchOrderDetails(id);
      setDetails(res);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : `Failed to load order ${id}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!orderId) return;
    let cancelled = false;
    fetchOrderDetails(orderId)
      .then((res) => {
        if (!cancelled) {
          setDetails(res);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : `Failed to load order ${orderId}`);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orderId]);

  if (!orderId) {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Order Details"
          description="Inspect state transitions, line items, financial totals, shipment manifests, and audit logs."
        />
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 max-w-lg space-y-3">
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
    error &&
    (error.toLowerCase().includes("authentication") ||
      error.toLowerCase().includes("authorized"));

  return (
    <div className="space-y-5">
      <PageHeader
        title={`Order ${orderId}`}
        description={
          details
            ? `Customer ${details.customer_id} · Payment ${details.payment_method} · Created ${new Date(details.created_at).toLocaleString()}`
            : "Loading persisted order state and audit trail"
        }
        meta={details && <StatusBadge status={details.status} />}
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
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
              onClick={() => loadDetails(orderId)}
            >
              Refresh
            </Button>
          </>
        }
      />

      {isAuthError ? (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-6 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-semibold text-[var(--text-primary)]">
              Authentication Required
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
        <ErrorState message={error} onRetry={() => loadDetails(orderId)} />
      ) : loading && !details ? (
        <Skeleton className="h-72 w-full" />
      ) : !details ? (
        <EmptyState title="Order not found" />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Items, Timeline & Agent Logs */}
          <div className="lg:col-span-8 space-y-5">
            {/* State Machine Timeline (order_events) */}
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
              <SectionHeader
                title="State Machine Timeline"
                description="Immutable lifecycle transitions recorded in order_events."
                className="mb-4"
              />
              {!details.events || details.events.length === 0 ? (
                <EmptyState title="No state events recorded" />
              ) : (
                <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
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

            {/* Line Items */}
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
              <SectionHeader title="Verified Catalog Items" className="mb-3" />
              <div className="border border-[var(--border-default)] rounded-[6px] overflow-hidden">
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

            {/* Agent Audit Logs */}
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)]">
              <SectionHeader title="Agent Execution Logs" className="mb-3" />
              {details.agent_logs.length === 0 ? (
                <EmptyState title="No agent logs persisted" />
              ) : (
                <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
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
          </div>

          {/* Right Column: Financials, Shipment, Notification */}
          <div className="lg:col-span-4 space-y-5">
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-3 text-[13px]">
              <SectionHeader title="Decimal Invoice Ledger" />
              <div className="space-y-2 pt-1">
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Subtotal</span>
                  <span className="font-mono tabular-nums">${Number(details.subtotal).toFixed(2)}</span>
                </div>
                <div className="flex justify-between text-[var(--status-success)]">
                  <span>Discounts</span>
                  <span className="font-mono tabular-nums">
                    -${Number(details.discount_amount).toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Sales Tax (8%)</span>
                  <span className="font-mono tabular-nums">
                    ${Number(details.tax_amount).toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Shipping</span>
                  <span className="font-mono tabular-nums">
                    ${Number(details.shipping_cost).toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-[var(--border-default)] font-semibold text-[15px]">
                  <span>Total Payable</span>
                  <span className="font-mono tabular-nums">${Number(details.total_amount).toFixed(2)}</span>
                </div>
              </div>
            </div>

            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-2 text-[13px]">
              <SectionHeader title="Shipment & Destination" />
              <div className="text-[12px] text-[var(--text-secondary)]">{details.shipping_address}</div>
              {details.shipment ? (
                <div className="pt-2 space-y-1.5 text-[12px]">
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Carrier</span>
                    <span className="font-medium">{details.shipment.carrier}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Tracking ID</span>
                    <span className="font-mono font-semibold text-[var(--accent-primary)]">
                      {details.shipment.tracking_id}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[var(--text-secondary)]">Status</span>
                    <StatusBadge status={details.shipment.status} />
                  </div>
                </div>
              ) : (
                <div className="text-[12px] text-[var(--text-muted)] pt-1">
                  No shipment dispatched ({details.hold_reason || details.status}).
                </div>
              )}
            </div>

            {details.notification_draft && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-2 text-[12px]">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                    Notification Draft
                  </span>
                  <Badge tone="neutral" mono>
                    {details.notification_draft.intent}
                  </Badge>
                </div>
                <div className="font-medium text-[var(--text-primary)]">
                  {details.notification_draft.subject}
                </div>
                <p className="text-[var(--text-secondary)] whitespace-pre-line">
                  {details.notification_draft.body}
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
