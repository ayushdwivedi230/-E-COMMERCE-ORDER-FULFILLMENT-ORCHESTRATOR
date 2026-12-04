import React, { useEffect, useState } from "react";
import { ArrowRight, Send } from "lucide-react";
import {
  createAsyncOrder,
  fetchCustomers,
  fetchOrderDetails,
  fetchProducts,
  processOrder,
} from "../api";
import type { Customer, OrderState, Product } from "../types";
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

interface CreateOrderPageProps {
  initialSku?: string | null;
  onOrderCreated?: (orderId: string) => void;
  onViewOrderDetails?: (orderId: string) => void;
  onRequireAuth?: () => void;
}

export const CreateOrderPage: React.FC<CreateOrderPageProps> = ({
  initialSku,
  onOrderCreated,
  onViewOrderDetails,
  onRequireAuth,
}) => {
  const { pushToast } = useToast();
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);

  // Execution mode: synchronous full pipeline vs async 202 Celery queue
  const [execMode, setExecMode] = useState<"sync" | "async">("sync");

  // Order Form State
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>("CUST-001");
  const [selectedSku, setSelectedSku] = useState<string>(initialSku || "KB-MECH-RGB");
  const [quantity, setQuantity] = useState<number>(1);
  const [couponCode, setCouponCode] = useState<string>("WELCOME10");
  const [shippingStreet, setShippingStreet] = useState<string>("742 Evergreen Terrace");
  const [shippingCity, setShippingCity] = useState<string>("Springfield");
  const [shippingState, setShippingState] = useState<string>("OR");
  const [shippingZip, setShippingZip] = useState<string>("97477");
  const [billingMismatch, setBillingMismatch] = useState<boolean>(false);
  const [simulatedFailedAttempts, setSimulatedFailedAttempts] = useState<number>(0);

  // Result State
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [orderResult, setOrderResult] = useState<OrderState | null>(null);
  const [asyncQueuedId, setAsyncQueuedId] = useState<string | null>(null);
  const [asyncStatus, setAsyncStatus] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchProducts(), fetchCustomers()])
      .then(([prods, custs]) => {
        if (cancelled) return;
        setProducts(prods);
        setCustomers(custs);
        if (custs.length > 0) setSelectedCustomerId(custs[0].id);
        if (initialSku) {
          setSelectedSku(initialSku);
        } else if (prods.length > 0) {
          setSelectedSku(prods[0].sku);
        }
      })
      .catch(() => {
        // Initial catalog load fallback cleanly handled
      });
    return () => {
      cancelled = true;
    };
  }, [initialSku]);

  const applyPreset = (type: "dispatch" | "invalid_sku" | "fraud_hold" | "stock_shortage") => {
    setErrorMsg(null);
    setOrderResult(null);
    setAsyncQueuedId(null);
    if (type === "dispatch") {
      setSelectedCustomerId("CUST-001");
      setSelectedSku("KB-MECH-RGB");
      setQuantity(1);
      setCouponCode("WELCOME10");
      setShippingStreet("742 Evergreen Terrace");
      setShippingCity("Springfield");
      setShippingState("OR");
      setShippingZip("97477");
      setBillingMismatch(false);
      setSimulatedFailedAttempts(0);
    } else if (type === "invalid_sku") {
      setSelectedCustomerId("CUST-001");
      setSelectedSku("NON-EXISTENT-SKU");
      setQuantity(1);
      setCouponCode("");
      setBillingMismatch(false);
      setSimulatedFailedAttempts(0);
    } else if (type === "fraud_hold") {
      setSelectedCustomerId("CUST-003");
      setSelectedSku("MON-4K-27");
      setQuantity(2);
      setCouponCode("");
      setShippingStreet("PO Box 9999");
      setShippingCity("Key West");
      setShippingState("FL");
      setShippingZip("33040");
      setBillingMismatch(true);
      setSimulatedFailedAttempts(2);
    } else if (type === "stock_shortage") {
      setSelectedCustomerId("CUST-001");
      setSelectedSku("KB-MECH-RGB");
      setQuantity(500);
      setCouponCode("");
      setBillingMismatch(false);
      setSimulatedFailedAttempts(0);
    }
  };

  const handleRunPipeline = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsProcessing(true);
    setErrorMsg(null);
    setOrderResult(null);
    setAsyncQueuedId(null);
    setAsyncStatus(null);

    const payload = {
      customer_id: selectedCustomerId,
      items: [{ sku: selectedSku, quantity: Number(quantity) }],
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
    };

    try {
      if (execMode === "sync") {
        const res = await processOrder(payload);
        setOrderResult(res);
        pushToast("success", `Order ${res.order_id}`, `Outcome: ${res.dispatch_status}`);
        if (onOrderCreated) onOrderCreated(res.order_id);
      } else {
        const accepted = await createAsyncOrder(payload);
        setAsyncQueuedId(accepted.order_id);
        setAsyncStatus(accepted.status);
        pushToast("info", `Queued ${accepted.order_id}`, "202 Accepted — dispatched to background worker");
        try {
          const details = await fetchOrderDetails(accepted.order_id);
          setAsyncStatus(details.status);
        } catch {
          // Worker may still be processing
        }
        if (onOrderCreated) onOrderCreated(accepted.order_id);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Pipeline execution failed";
      setErrorMsg(msg);
      pushToast("error", "Order Submission Error", msg);
    } finally {
      setIsProcessing(false);
    }
  };

  const selectedProduct = products.find((p) => p.sku === selectedSku);
  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId);
  const skuInCatalog = products.some((p) => p.sku === selectedSku);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Create Order"
        description="Submit orders through Validation, Atomic Inventory Lock, Deterministic Fraud Screening, Pricing, and Dispatch."
        actions={
          <div className="flex items-center gap-1.5 flex-wrap">
            <Button size="sm" variant="secondary" onClick={() => applyPreset("dispatch")}>
              Preset: Clean Dispatch
            </Button>
            <Button size="sm" variant="secondary" onClick={() => applyPreset("fraud_hold")}>
              Preset: Fraud Hold
            </Button>
            <Button size="sm" variant="secondary" onClick={() => applyPreset("stock_shortage")}>
              Preset: Stock Shortage
            </Button>
            <Button size="sm" variant="secondary" onClick={() => applyPreset("invalid_sku")}>
              Preset: Unknown SKU
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Order Payload Builder */}
        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-5 shadow-[var(--shadow-subtle)] space-y-4">
          <SectionHeader
            title="Order Payload"
            description="Configure customer, catalog line item, and dispatch parameters."
          />

          <Tabs
            value={execMode}
            onChange={(v) => setExecMode(v as "sync" | "async")}
            items={[
              { id: "sync", label: "Synchronous (/process)" },
              { id: "async", label: "Async Queue (202 Accepted)" },
            ]}
          />

          <form onSubmit={handleRunPipeline} className="space-y-3.5">
            <Select
              label="Customer Account"
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.id}) — {c.history_stats?.risk_tier || "LOW"}
                </option>
              ))}
            </Select>
            {selectedCustomer?.history_stats && (
              <div className="text-[11px] font-mono text-[var(--text-secondary)] bg-[var(--bg-hover)] border border-[var(--border-default)] rounded-[6px] px-2.5 py-1.5 flex justify-between">
                <span>Prior Orders: {selectedCustomer.history_stats.total_orders}</span>
                <span>Suspicious: {selectedCustomer.history_stats.suspicious_orders}</span>
                <span>Tier: {selectedCustomer.history_stats.risk_tier}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                {skuInCatalog ? (
                  <Select
                    label="Product SKU"
                    value={selectedSku}
                    onChange={(e) => setSelectedSku(e.target.value)}
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.sku}>
                        {p.sku} — {p.name} (${Number(p.price).toFixed(2)})
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input
                    label="Product SKU (Custom / Invalid Test)"
                    value={selectedSku}
                    onChange={(e) => setSelectedSku(e.target.value)}
                    className="font-mono"
                  />
                )}
              </div>
              <Input
                label="Quantity"
                type="number"
                min={1}
                value={quantity}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
              />
            </div>

            {selectedProduct && (
              <div className="text-[11px] font-mono text-[var(--text-secondary)] flex items-center justify-between">
                <span>Available Stock: {selectedProduct.stock_quantity} units</span>
                <span>Unit Price: ${Number(selectedProduct.price).toFixed(2)}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Coupon Code"
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                placeholder="WELCOME10 / SAVE20"
                className="font-mono"
              />
              <Input
                label="Simulated Failed Attempts"
                type="number"
                min={0}
                max={10}
                value={simulatedFailedAttempts}
                onChange={(e) => setSimulatedFailedAttempts(Number(e.target.value) || 0)}
              />
            </div>

            <div className="space-y-2.5 pt-2 border-t border-[var(--border-default)]">
              <div className="text-[12px] font-semibold text-[var(--text-primary)]">
                Shipping Destination
              </div>
              <Input
                label="Street"
                value={shippingStreet}
                onChange={(e) => setShippingStreet(e.target.value)}
              />
              <div className="grid grid-cols-3 gap-2">
                <Input
                  label="City"
                  value={shippingCity}
                  onChange={(e) => setShippingCity(e.target.value)}
                />
                <Input
                  label="State"
                  value={shippingState}
                  onChange={(e) => setShippingState(e.target.value)}
                />
                <Input
                  label="Postal"
                  value={shippingZip}
                  onChange={(e) => setShippingZip(e.target.value)}
                />
              </div>
              <Checkbox
                label="Simulate Billing / Shipping Mismatch"
                description="Adds +15 fraud risk score during deterministic screening."
                checked={billingMismatch}
                onChange={(e) => setBillingMismatch(e.target.checked)}
              />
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
              loading={isProcessing}
              leftIcon={<Send className="w-4 h-4" />}
              className="w-full"
            >
              {execMode === "sync"
                ? "Trigger Multi-Agent Fulfillment Pipeline"
                : "Queue Asynchronous Order (202 Accepted)"}
            </Button>
          </form>
        </div>

        {/* Right: Execution Result, Ledger & Logs */}
        <div className="lg:col-span-7 space-y-4">
          {asyncQueuedId && (
            <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 shadow-[var(--shadow-subtle)] flex items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-sm text-[var(--text-primary)]">
                    {asyncQueuedId}
                  </span>
                  <StatusBadge status={asyncStatus || "RECEIVED"} />
                </div>
                <p className="text-[12px] text-[var(--text-secondary)] mt-1">
                  Accepted asynchronously via Redis/Celery queue. Click Deep Audit View to monitor transitions.
                </p>
              </div>
              {onViewOrderDetails && (
                <Button
                  size="sm"
                  variant="secondary"
                  rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  onClick={() => onViewOrderDetails(asyncQueuedId)}
                >
                  Deep Audit View
                </Button>
              )}
            </div>
          )}

          {orderResult ? (
            <>
              <PipelineStepper orderState={orderResult} isProcessing={isProcessing} />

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
                        : `Validation: ${orderResult.validation_status} · Fraud Score: ${orderResult.fraud_score}/100`}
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

                {orderResult.fraud_ai_reasoning && (
                  <div className="border border-[var(--border-default)] rounded-[6px] p-3 bg-[var(--bg-hover)] text-[12px]">
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-semibold text-[var(--text-primary)]">
                        Risk Evaluation Summary
                      </span>
                      <Badge tone="neutral" mono>
                        Score {orderResult.fraud_score}/100
                      </Badge>
                    </div>
                    <p className="text-[var(--text-secondary)]">{orderResult.fraud_ai_reasoning}</p>
                  </div>
                )}
              </div>

              <AgentLogViewer logs={orderResult.agent_execution_logs} />
            </>
          ) : (
            !asyncQueuedId && (
              <div className="space-y-4">
                <PipelineStepper orderState={null} isProcessing={isProcessing} />
                <EmptyState
                  title="Ready to orchestrate"
                  description="Select a preset scenario or configure an order on the left, then execute the fulfillment pipeline."
                />
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
};
