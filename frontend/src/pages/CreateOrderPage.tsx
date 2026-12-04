import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Clock,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  WifiOff,
} from "lucide-react";
import {
  createAsyncOrder,
  createIdempotencyKey,
  fetchCustomers,
  fetchOrderDetails,
  fetchProducts,
  processOrder,
} from "../api";
import { queryKeys } from "../api/queryClient";
import { AgentLogViewer } from "../components/AgentLogViewer";
import { PipelineStepper } from "../components/PipelineStepper";
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Input,
  PageHeader,
  SectionHeader,
  Select,
  StatusBadge,
  Tabs,
  useToast,
} from "../components/ui";
import type { AsyncOrderAccepted, OrderState } from "../types";

interface LineItemDraft {
  id: string;
  sku: string;
  quantity: number;
}

interface CreateOrderPageProps {
  initialSku?: string | null;
  userRole?: string | null;
  userCustomerId?: string | null;
  onOrderCreated?: (orderId: string) => void;
  onViewOrderDetails?: (orderId: string) => void;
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

export const CreateOrderPage: React.FC<CreateOrderPageProps> = ({
  initialSku,
  userRole,
  userCustomerId,
  onOrderCreated,
  onViewOrderDetails,
  onRequireAuth,
}) => {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const isStaff = userRole === "admin" || userRole === "fraud_auditor";
  const isCustomer = userRole === "customer";

  const [execMode, setExecMode] = useState<"sync" | "async">("sync");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    userCustomerId || "CUST-001",
  );
  const [lineItems, setLineItems] = useState<LineItemDraft[]>([
    { id: "line-1", sku: initialSku || "KB-MECH-RGB", quantity: 1 },
  ]);
  const [couponCode, setCouponCode] = useState<string>("WELCOME10");
  const [shippingStreet, setShippingStreet] = useState<string>("742 Evergreen Terrace");
  const [shippingCity, setShippingCity] = useState<string>("Springfield");
  const [shippingState, setShippingState] = useState<string>("OR");
  const [shippingZip, setShippingZip] = useState<string>("97477");
  const [billingMismatch, setBillingMismatch] = useState<boolean>(false);
  const [simulatedFailedAttempts, setSimulatedFailedAttempts] = useState<number>(0);

  // Preserved Idempotency-Key across retries of the same logical submission
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => createIdempotencyKey());
  const [orderResult, setOrderResult] = useState<OrderState | null>(null);
  const [asyncAccepted, setAsyncAccepted] = useState<AsyncOrderAccepted | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const { data: products = [] } = useQuery({
    queryKey: queryKeys.products(),
    queryFn: ({ signal }) => fetchProducts({ signal }),
    staleTime: 30_000,
  });

  const { data: customers = [] } = useQuery({
    queryKey: queryKeys.customers,
    queryFn: ({ signal }) => fetchCustomers(signal),
    enabled: Boolean(userRole),
    staleTime: 30_000,
  });

  const effectiveCustomerId =
    isCustomer && userCustomerId
      ? userCustomerId
      : customers.length > 0 && !customers.some((c) => c.id === selectedCustomerId)
        ? customers[0].id
        : selectedCustomerId;

  // Adaptive polling for accepted asynchronous orders until terminal/hold state
  const {
    data: asyncDetails,
    isError: asyncPollError,
    error: asyncPollErrObj,
  } = useQuery({
    queryKey: queryKeys.orderDetails(asyncAccepted?.order_id || "__none__"),
    queryFn: ({ signal }) => fetchOrderDetails(asyncAccepted!.order_id, signal),
    enabled: Boolean(asyncAccepted?.order_id),
    refetchInterval: (query) => {
      const currentStatus = query.state.data?.status || asyncAccepted?.status;
      if (currentStatus && TERMINAL_OR_HOLD_STATES.has(currentStatus)) {
        return false;
      }
      return 1200;
    },
    retry: 2,
  });

  const refreshIdempotency = () => {
    setIdempotencyKey(createIdempotencyKey());
  };

  const applyPreset = (type: "dispatch" | "multi_item" | "invalid_sku" | "fraud_hold" | "stock_shortage") => {
    setErrorMsg(null);
    setOrderResult(null);
    setAsyncAccepted(null);
    refreshIdempotency();

    if (type === "dispatch") {
      setSelectedCustomerId(isCustomer && userCustomerId ? userCustomerId : "CUST-001");
      setLineItems([{ id: "line-1", sku: "KB-MECH-RGB", quantity: 1 }]);
      setCouponCode("WELCOME10");
      setShippingStreet("742 Evergreen Terrace");
      setShippingCity("Springfield");
      setShippingState("OR");
      setShippingZip("97477");
      setBillingMismatch(false);
      setSimulatedFailedAttempts(0);
    } else if (type === "multi_item") {
      setSelectedCustomerId(isCustomer && userCustomerId ? userCustomerId : "CUST-001");
      setLineItems([
        { id: "line-1", sku: "KB-MECH-RGB", quantity: 1 },
        { id: "line-2", sku: "HUB-USBC-8P", quantity: 2 },
      ]);
      setCouponCode("SAVE20");
      setShippingStreet("742 Evergreen Terrace");
      setShippingCity("Springfield");
      setShippingState("OR");
      setShippingZip("97477");
      setBillingMismatch(false);
      setSimulatedFailedAttempts(0);
    } else if (type === "invalid_sku") {
      setSelectedCustomerId(isCustomer && userCustomerId ? userCustomerId : "CUST-001");
      setLineItems([{ id: "line-1", sku: "NON-EXISTENT-SKU", quantity: 1 }]);
      setCouponCode("");
      setBillingMismatch(false);
      setSimulatedFailedAttempts(0);
    } else if (type === "fraud_hold") {
      if (!isCustomer) setSelectedCustomerId("CUST-003");
      setLineItems([{ id: "line-1", sku: "MON-4K-27", quantity: 2 }]);
      setCouponCode("");
      setShippingStreet("PO Box 9999");
      setShippingCity("Key West");
      setShippingState("FL");
      setShippingZip("33040");
      setBillingMismatch(true);
      setSimulatedFailedAttempts(2);
    } else if (type === "stock_shortage") {
      setSelectedCustomerId(isCustomer && userCustomerId ? userCustomerId : "CUST-001");
      setLineItems([{ id: "line-1", sku: "MON-CRV-32", quantity: 1 }]);
      setCouponCode("");
      setBillingMismatch(false);
      setSimulatedFailedAttempts(0);
    }
  };

  const buildPayload = (): Record<string, unknown> => ({
    customer_id: effectiveCustomerId,
    items: lineItems.map((li) => ({ sku: li.sku.trim(), quantity: Number(li.quantity) })),
    shipping_address: {
      street: shippingStreet,
      city: shippingCity,
      state: shippingState,
      postal_code: shippingZip,
      country: "USA",
    },
    payment_information: {
      payment_method: "CREDIT_CARD",
      payment_status: "AUTHORIZED",
      transaction_token: "tok_live_orderflow",
      billing_address: billingMismatch
        ? {
            street: "PO Box 111",
            city: "Anchorage",
            state: "AK",
            postal_code: "99501",
            country: "USA",
          }
        : {
            street: shippingStreet,
            city: shippingCity,
            state: shippingState,
            postal_code: shippingZip,
            country: "USA",
          },
    },
    coupon_code: couponCode || undefined,
    simulate_recent_failed_attempts: simulatedFailedAttempts,
  });

  const submitMutation = useMutation({
    mutationFn: async (opts: { key: string; mode: "sync" | "async"; payload: Record<string, unknown> }) => {
      if (opts.mode === "sync") {
        return { mode: "sync" as const, res: await processOrder(opts.payload, opts.key) };
      }
      return { mode: "async" as const, res: await createAsyncOrder(opts.payload, opts.key) };
    },
    onSuccess: async (outcome) => {
      await qc.invalidateQueries({ queryKey: ["orders"] });
      await qc.invalidateQueries({ queryKey: ["products"] });
      await qc.invalidateQueries({ queryKey: queryKeys.notifications });
      if (outcome.mode === "sync") {
        setOrderResult(outcome.res);
        setAsyncAccepted(null);
        pushToast("success", `Order ${outcome.res.order_id}`, `Outcome: ${outcome.res.dispatch_status}`);
        if (onOrderCreated) onOrderCreated(outcome.res.order_id);
      } else {
        setAsyncAccepted(outcome.res);
        setOrderResult(null);
        pushToast("info", `202 Accepted: ${outcome.res.order_id}`, "Queued in background worker. Tracking transitions...");
        if (onOrderCreated) onOrderCreated(outcome.res.order_id);
      }
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : "Pipeline execution failed";
      setErrorMsg(msg);
      pushToast("error", "Order Submission Error", msg);
    },
  });

  const handleRunPipeline = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    submitMutation.mutate({ key: idempotencyKey, mode: execMode, payload: buildPayload() });
  };

  const selectedCustomer = customers.find((c) => c.id === effectiveCustomerId);
  const catalogBySku = useMemo(
    () => new Map(products.map((p) => [p.sku, p])),
    [products],
  );
  const estimatedSubtotal = useMemo(() => {
    return lineItems.reduce((acc, item) => {
      const p = catalogBySku.get(item.sku);
      return acc + (p ? Number(p.price) * item.quantity : 0);
    }, 0);
  }, [lineItems, catalogBySku]);

  const addLineItem = () => {
    const nextSku =
      products.find((p) => !lineItems.some((l) => l.sku === p.sku) && p.stock_quantity > 0)?.sku ||
      products[0]?.sku ||
      "KB-MECH-RGB";
    setLineItems((prev) => [
      ...prev,
      { id: `line-${Date.now()}`, sku: nextSku, quantity: 1 },
    ]);
    refreshIdempotency();
  };

  const updateLineItem = (id: string, patch: Partial<LineItemDraft>) => {
    setLineItems((prev) => prev.map((li) => (li.id === id ? { ...li, ...patch } : li)));
    refreshIdempotency();
  };

  const removeLineItem = (id: string) => {
    setLineItems((prev) => (prev.length > 1 ? prev.filter((li) => li.id !== id) : prev));
    refreshIdempotency();
  };

  const liveAsyncStatus = asyncDetails?.status || asyncAccepted?.status || null;
  const isAsyncTerminal = liveAsyncStatus ? TERMINAL_OR_HOLD_STATES.has(liveAsyncStatus) : false;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Create Fulfillment Order"
        description="Submit single or multi-item orders synchronously or via 202 Accepted asynchronous Celery workers with Idempotency-Key protection."
        actions={
          <div className="flex items-center gap-1.5 flex-wrap">
            <Button size="sm" variant="secondary" onClick={() => applyPreset("dispatch")}>
              Clean Dispatch
            </Button>
            <Button size="sm" variant="secondary" onClick={() => applyPreset("multi_item")}>
              Multi-Item Order
            </Button>
            {isStaff && (
              <>
                <Button size="sm" variant="secondary" onClick={() => applyPreset("fraud_hold")}>
                  Fraud Hold
                </Button>
                <Button size="sm" variant="secondary" onClick={() => applyPreset("stock_shortage")}>
                  Out of Stock
                </Button>
                <Button size="sm" variant="secondary" onClick={() => applyPreset("invalid_sku")}>
                  Unknown SKU
                </Button>
              </>
            )}
          </div>
        }
      />

      {!userRole && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 flex items-center justify-between gap-4">
          <div className="text-[13px] text-[var(--text-secondary)]">
            Authentication is required to submit orders. Sign in as a Customer or Administrator to run the pipeline.
          </div>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Multi-Item Order Payload Builder */}
        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-4">
          <SectionHeader
            title="Order Payload"
            description="Configure customer, multi-item SKUs, and fulfillment execution mode."
          />

          <Tabs
            value={execMode}
            onChange={(v) => setExecMode(v as "sync" | "async")}
            items={[
              { id: "sync", label: "Synchronous (/process)" },
              { id: "async", label: "Async Worker (202 Accepted)" },
            ]}
          />

          <form onSubmit={handleRunPipeline} className="space-y-4">
            {customers.length > 0 ? (
              <Select
                label="Customer Account"
                value={effectiveCustomerId}
                disabled={isCustomer}
                onChange={(e) => {
                  setSelectedCustomerId(e.target.value);
                  refreshIdempotency();
                }}
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.id})
                    {c.history_stats ? ` — ${c.history_stats.risk_tier}` : ""}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                label="Customer ID"
                value={effectiveCustomerId}
                disabled={isCustomer}
                onChange={(e) => {
                  setSelectedCustomerId(e.target.value);
                  refreshIdempotency();
                }}
                className="font-mono"
              />
            )}

            {isStaff && selectedCustomer?.history_stats && (
              <div className="text-[11px] font-mono text-[var(--text-secondary)] bg-[var(--bg-hover)] border border-[var(--border-default)] rounded-[6px] px-2.5 py-1.5 flex justify-between">
                <span>Prior Orders: {selectedCustomer.history_stats.total_orders}</span>
                <span>Suspicious: {selectedCustomer.history_stats.suspicious_orders}</span>
                <span>Tier: {selectedCustomer.history_stats.risk_tier}</span>
              </div>
            )}

            {/* Multi-Item Line Items Builder */}
            <div className="space-y-2.5 pt-2 border-t border-[var(--border-default)]">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                  Line Items ({lineItems.length})
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                  onClick={addLineItem}
                >
                  Add Item
                </Button>
              </div>

              <div className="space-y-2.5">
                {lineItems.map((line) => {
                  const catalogProd = catalogBySku.get(line.sku);
                  const knownSku = Boolean(catalogProd);
                  return (
                    <div
                      key={line.id}
                      className="p-3 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-hover)] space-y-2"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                        <div className="sm:col-span-7">
                          {knownSku ? (
                            <Select
                              label="Product SKU"
                              value={line.sku}
                              onChange={(e) => updateLineItem(line.id, { sku: e.target.value })}
                            >
                              {products.map((p) => (
                                <option key={p.id} value={p.sku}>
                                  {p.sku} — {p.name} (${Number(p.price).toFixed(2)})
                                </option>
                              ))}
                            </Select>
                          ) : (
                            <Input
                              label="Custom / Invalid SKU"
                              value={line.sku}
                              onChange={(e) => updateLineItem(line.id, { sku: e.target.value })}
                              className="font-mono"
                            />
                          )}
                        </div>
                        <div className="sm:col-span-3">
                          <Input
                            label="Qty"
                            type="number"
                            min={1}
                            value={line.quantity}
                            onChange={(e) =>
                              updateLineItem(line.id, {
                                quantity: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                          />
                        </div>
                        <div className="sm:col-span-2 flex justify-end">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={lineItems.length === 1}
                            onClick={() => removeLineItem(line.id)}
                            aria-label="Remove line item"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                          </Button>
                        </div>
                      </div>
                      {catalogProd && (
                        <div className="text-[11px] font-mono text-[var(--text-secondary)] flex items-center justify-between">
                          <span>
                            Available: {catalogProd.stock_quantity} · Reserved:{" "}
                            {catalogProd.reserved_quantity ?? 0}
                          </span>
                          <span>
                            Line Est: ${(Number(catalogProd.price) * line.quantity).toFixed(2)}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="text-[12px] font-mono text-[var(--text-primary)] flex justify-between px-1">
                <span>Estimated Catalog Subtotal</span>
                <span className="font-semibold tabular-nums">${estimatedSubtotal.toFixed(2)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Coupon Code"
                value={couponCode}
                onChange={(e) => {
                  setCouponCode(e.target.value.toUpperCase());
                  refreshIdempotency();
                }}
                placeholder="WELCOME10 / SAVE20"
                className="font-mono"
              />
              {isStaff && (
                <Input
                  label="Simulated Failed Attempts"
                  type="number"
                  min={0}
                  max={10}
                  value={simulatedFailedAttempts}
                  onChange={(e) => {
                    setSimulatedFailedAttempts(Number(e.target.value) || 0);
                    refreshIdempotency();
                  }}
                />
              )}
            </div>

            <div className="space-y-2.5 pt-2 border-t border-[var(--border-default)]">
              <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                Shipping Destination
              </div>
              <Input
                label="Street"
                value={shippingStreet}
                onChange={(e) => {
                  setShippingStreet(e.target.value);
                  refreshIdempotency();
                }}
              />
              <div className="grid grid-cols-3 gap-2">
                <Input
                  label="City"
                  value={shippingCity}
                  onChange={(e) => {
                    setShippingCity(e.target.value);
                    refreshIdempotency();
                  }}
                />
                <Input
                  label="State"
                  value={shippingState}
                  onChange={(e) => {
                    setShippingState(e.target.value);
                    refreshIdempotency();
                  }}
                />
                <Input
                  label="Postal"
                  value={shippingZip}
                  onChange={(e) => {
                    setShippingZip(e.target.value);
                    refreshIdempotency();
                  }}
                />
              </div>
              {isStaff && (
                <Checkbox
                  label="Simulate Billing / Shipping Mismatch"
                  description="Adds +15 fraud risk score during deterministic screening."
                  checked={billingMismatch}
                  onChange={(e) => {
                    setBillingMismatch(e.target.checked);
                    refreshIdempotency();
                  }}
                />
              )}
            </div>

            {/* Idempotency Key Strip */}
            <div className="p-2.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-hover)] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-[var(--accent-primary)]" />
                  Idempotency-Key (Replay Protected)
                </div>
                <div className="font-mono text-[11px] text-[var(--text-primary)] truncate">
                  {idempotencyKey}
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                leftIcon={<RefreshCw className="w-3 h-3" />}
                onClick={refreshIdempotency}
                title="Generate fresh key for a distinct submission"
              >
                New Key
              </Button>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-[6px] border border-[var(--status-error-border)] bg-[var(--status-error-bg)] text-[12px] text-[var(--status-error)] flex items-center justify-between gap-2">
                <span>{errorMsg}</span>
                {errorMsg.toLowerCase().includes("authentication") && onRequireAuth && (
                  <Button size="sm" variant="secondary" onClick={onRequireAuth}>
                    Sign In
                  </Button>
                )}
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              loading={submitMutation.isPending}
              leftIcon={<Send className="w-4 h-4" />}
              className="w-full"
            >
              {execMode === "sync"
                ? "Trigger Multi-Agent Fulfillment Pipeline"
                : "Queue Asynchronous Order (202 Accepted)"}
            </Button>
          </form>
        </div>

        {/* Right: Execution Result, Live 202 Tracking, Ledger & Logs */}
        <div className="lg:col-span-7 space-y-4">
          {asyncAccepted && (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-default)]">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-[15px] text-[var(--text-primary)]">
                      {asyncAccepted.order_id}
                    </span>
                    <StatusBadge status={liveAsyncStatus || "RECEIVED"} />
                    {!isAsyncTerminal && (
                      <Badge tone="info" mono>
                        POLLING
                      </Badge>
                    )}
                  </div>
                  <p className="text-[12px] text-[var(--text-secondary)] mt-1">
                    {isAsyncTerminal
                      ? `Background worker reached status ${liveAsyncStatus}.`
                      : "HTTP 202 Accepted: queued cleanly for worker execution. Awaiting terminal fulfillment status..."}
                  </p>
                </div>

                {onViewOrderDetails && (
                  <Button
                    size="sm"
                    variant="primary"
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                    onClick={() => onViewOrderDetails(asyncAccepted.order_id)}
                  >
                    Deep Audit View
                  </Button>
                )}
              </div>

              {asyncPollError && (
                <div className="px-3 py-2 rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[12px] text-[var(--status-warning)] flex items-center gap-2">
                  <WifiOff className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Temporary polling interruption ({asyncPollErrObj instanceof Error ? asyncPollErrObj.message : "Retrying"}). Order remains queued safely.
                  </span>
                </div>
              )}

              {asyncDetails?.tracking_id && (
                <div className="p-3 rounded-[6px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[12px] text-[var(--status-success)] font-mono flex items-center justify-between">
                  <span>Dispatched · Tracking: {asyncDetails.tracking_id}</span>
                  <span>Payable: ${Number(asyncDetails.total_amount || 0).toFixed(2)}</span>
                </div>
              )}

              {asyncDetails?.hold_reason && (
                <div className="p-3 rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[12px] text-[var(--status-warning)]">
                  {asyncDetails.hold_reason}
                </div>
              )}

              {/* Live Activity Timeline from order_events */}
              <div>
                <div className="text-[12px] font-semibold text-[var(--text-primary)] mb-2 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                  Live Lifecycle Timeline
                </div>
                {asyncDetails?.events && asyncDetails.events.length > 0 ? (
                  <div className="divide-y divide-[var(--border-default)] border border-[var(--border-default)] rounded-[6px]">
                    {asyncDetails.events.map((ev) => (
                      <div key={ev.id} className="p-2.5 flex items-start justify-between gap-3 text-[12px]">
                        <div>
                          <div className="flex items-center gap-1.5">
                            <StatusBadge status={ev.to_status} />
                            <span className="font-medium text-[var(--text-primary)]">{ev.actor}</span>
                          </div>
                          {ev.reason && (
                            <div className="text-[var(--text-secondary)] mt-0.5">{ev.reason}</div>
                          )}
                        </div>
                        <span className="font-mono text-[11px] text-[var(--text-muted)] shrink-0">
                          {new Date(ev.created_at).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="p-3 text-[12px] text-[var(--text-secondary)] border border-[var(--border-default)] rounded-[6px]">
                    Initial acceptance logged (`RECEIVED`). Waiting for worker state transition...
                  </div>
                )}
              </div>
            </div>
          )}

          {orderResult ? (
            <>
              <PipelineStepper orderState={orderResult} isProcessing={submitMutation.isPending} />

              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-default)]">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[15px] font-semibold text-[var(--text-primary)]">
                        {orderResult.order_id}
                      </span>
                      <StatusBadge status={orderResult.dispatch_status} />
                    </div>
                    <div className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                      {orderResult.tracking_id
                        ? `Carrier: ${orderResult.carrier} · Tracking: ${orderResult.tracking_id}`
                        : `Validation: ${orderResult.validation_status} · ${isStaff ? `Fraud Score: ${orderResult.fraud_score}/100` : orderResult.hold_reason || "Status recorded"}`}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      <div className="text-[11px] text-[var(--text-muted)] uppercase">Payable</div>
                      <div className="text-[18px] font-semibold font-mono tabular-nums text-[var(--text-primary)]">
                        ${Number(orderResult.final_amount || 0).toFixed(2)}
                      </div>
                    </div>
                    {onViewOrderDetails && (
                      <Button
                        size="sm"
                        variant="secondary"
                        rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                        onClick={() => onViewOrderDetails(orderResult.order_id)}
                      >
                        Deep Audit View
                      </Button>
                    )}
                  </div>
                </div>

                {/* Financial Summary Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
                  <div className="border border-[var(--border-default)] rounded-[6px] p-2.5">
                    <div className="text-[var(--text-muted)]">Subtotal</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5">
                      ${Number(orderResult.subtotal || 0).toFixed(2)}
                    </div>
                  </div>
                  <div className="border border-[var(--border-default)] rounded-[6px] p-2.5">
                    <div className="text-[var(--text-muted)]">Discount</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5 text-[var(--status-success)]">
                      -${Number(orderResult.discount_amount || 0).toFixed(2)}
                    </div>
                  </div>
                  <div className="border border-[var(--border-default)] rounded-[6px] p-2.5">
                    <div className="text-[var(--text-muted)]">Tax (8%)</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5">
                      ${Number(orderResult.tax_amount || 0).toFixed(2)}
                    </div>
                  </div>
                  <div className="border border-[var(--border-default)] rounded-[6px] p-2.5">
                    <div className="text-[var(--text-muted)]">Shipping</div>
                    <div className="font-mono font-semibold tabular-nums mt-0.5">
                      ${Number(orderResult.shipping_cost || 0).toFixed(2)}
                    </div>
                  </div>
                </div>

                {isStaff && orderResult.fraud_ai_reasoning && (
                  <div className="border border-[var(--border-default)] rounded-[6px] p-3 bg-[var(--bg-hover)] text-[12px]">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-[var(--text-primary)]">
                        AI Risk Advisory Summary (Non-Authoritative)
                      </span>
                      <Badge tone="neutral" mono>
                        Score {orderResult.fraud_score}/100
                      </Badge>
                    </div>
                    <p className="text-[var(--text-secondary)]">{orderResult.fraud_ai_reasoning}</p>
                  </div>
                )}
              </div>

              {isStaff && <AgentLogViewer logs={orderResult.agent_execution_logs} />}
            </>
          ) : (
            !asyncAccepted && (
              <div className="space-y-4">
                <PipelineStepper orderState={null} isProcessing={submitMutation.isPending} />
                <EmptyState
                  title="Ready to orchestrate"
                  description="Configure one or more SKUs on the left and submit synchronously or via the 202 async worker queue."
                />
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
