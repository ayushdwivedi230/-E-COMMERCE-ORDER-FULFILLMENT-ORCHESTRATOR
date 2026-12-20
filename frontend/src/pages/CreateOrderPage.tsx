import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Minus,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  WifiOff,
} from "lucide-react";
import {
  createAsyncOrder,
  createIdempotencyKey,
  fetchAuthCapabilities,
  fetchCustomers,
  fetchOrderDetails,
  fetchProducts,
  processOrder,
} from "../api";
import { queryKeys } from "../api/queryClient";
import { FulfillmentCanvas } from "../components/FulfillmentCanvas";
import {
  CategoryProductIllustration,
  OrderConfirmedIllustration,
} from "../components/illustrations/LogisticsIllustrations";
import {
  Badge,
  Button,
  Checkbox,
  Input,
  PageHeader,
  SectionHeader,
  Select,
  StatusBadge,
  useToast,
} from "../components/ui";
import type { AsyncOrderAccepted, OrderState } from "../types";
import type { CartItem } from "./CartPage";

interface LineItemDraft {
  id: string;
  sku: string;
  quantity: number;
}

interface CreateOrderPageProps {
  initialSku?: string | null;
  initialQty?: number;
  initialItems?: CartItem[];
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

const WIZARD_STEPS = [
  { id: 1, title: "Select Products" },
  { id: 2, title: "Quantities & Options" },
  { id: 3, title: "Shipping Details" },
  { id: 4, title: "Review & Submit" },
  { id: 5, title: "Live Fulfillment" },
];

export const CreateOrderPage: React.FC<CreateOrderPageProps> = ({
  initialSku,
  initialQty = 1,
  initialItems,
  userRole,
  userCustomerId,
  onOrderCreated,
  onViewOrderDetails,
  onRequireAuth,
}) => {
  const { pushToast } = useToast();
  const qc = useQueryClient();
  const isStaff = userRole === "admin" || userRole === "fraud_auditor" || userRole === "operator";
  const isCustomer = userRole === "customer";

  const [step, setStep] = useState<number>(initialItems?.length ? 3 : 1);
  const [selectedExecMode, setExecMode] = useState<"sync" | "async">("sync");
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    userCustomerId || "CUST-001",
  );
  const [lineItems, setLineItems] = useState<LineItemDraft[]>(() => initialItems?.length
    ? initialItems.map((item) => ({ id: item.sku, ...item }))
    : [{ id: "line-1", sku: initialSku || "", quantity: Math.max(1, initialQty) }]);
  const [couponCode, setCouponCode] = useState("");
  const [shippingStreet, setShippingStreet] = useState("");
  const [shippingCity, setShippingCity] = useState("");
  const [shippingState, setShippingState] = useState("");
  const [shippingZip, setShippingZip] = useState("");
  const [billingMismatch, setBillingMismatch] = useState<boolean>(false);
  const [simulatedFailedAttempts, setSimulatedFailedAttempts] = useState<number>(0);

  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => createIdempotencyKey());
  const [orderResult, setOrderResult] = useState<OrderState | null>(null);
  const [asyncAccepted, setAsyncAccepted] = useState<AsyncOrderAccepted | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { data: capabilities } = useQuery({ queryKey: queryKeys.capabilities, queryFn: fetchAuthCapabilities });
  const asyncEnabled = capabilities?.async_order_processing === true;
  const execMode = asyncEnabled ? selectedExecMode : "sync";
  const demo = capabilities?.demo_mode === true;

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

  const refreshIdempotency = () => setIdempotencyKey(createIdempotencyKey());

  const applyPreset = (
    type: "dispatch" | "multi_item" | "invalid_sku" | "fraud_hold" | "stock_shortage",
  ) => {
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
      payment_method: demo ? "CREDIT_CARD" : "MANUAL",
      payment_status: demo ? "AUTHORIZED" : "PENDING",
      transaction_token: demo ? "tok_demo_orderflow" : "manual_order",
      billing_address: demo && billingMismatch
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
    simulate_recent_failed_attempts: demo ? simulatedFailedAttempts : 0,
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
      setStep(5);
      if (outcome.mode === "sync") {
        setOrderResult(outcome.res);
        setAsyncAccepted(null);
        pushToast("success", `Order ${outcome.res.order_id}`, `Status: ${outcome.res.dispatch_status}`);
        if (onOrderCreated) onOrderCreated(outcome.res.order_id);
      } else {
        setAsyncAccepted(outcome.res);
        setOrderResult(null);
        pushToast("info", `Order ${outcome.res.order_id} Confirmed`, "Processing live fulfillment steps...");
        if (onOrderCreated) onOrderCreated(outcome.res.order_id);
      }
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : "Order submission failed";
      setErrorMsg(msg);
      pushToast("error", "Order Submission Error", msg);
    },
  });

  const handleRunPipeline = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitMutation.isPending) return;
    if (lineItems.some((item) => !item.sku.trim() || !Number.isInteger(item.quantity) || item.quantity < 1)
      || !shippingStreet.trim() || !shippingCity.trim() || !shippingState.trim() || !shippingZip.trim()) {
      setErrorMsg("Select valid products and complete the shipping address before submitting.");
      return;
    }
    setErrorMsg(null);
    submitMutation.mutate({ key: idempotencyKey, mode: execMode, payload: buildPayload() });
  };

  const catalogBySku = useMemo(() => new Map(products.map((p) => [p.sku, p])), [products]);
  const estimatedSubtotal = useMemo(
    () =>
      lineItems.reduce((acc, item) => {
        const p = catalogBySku.get(item.sku);
        return acc + (p ? Number(p.price) * item.quantity : 0);
      }, 0),
    [lineItems, catalogBySku],
  );
  const estimatedDiscount = useMemo(() => {
    if (couponCode === "WELCOME10") return +(estimatedSubtotal * 0.1).toFixed(2);
    if (couponCode === "SAVE20") return +(estimatedSubtotal * 0.2).toFixed(2);
    return 0;
  }, [estimatedSubtotal, couponCode]);
  const discounted = Math.max(0, estimatedSubtotal - estimatedDiscount);
  const estimatedShipping = discounted >= 100 || discounted === 0 ? 0 : 5;
  const estimatedTax = +(discounted * 0.08).toFixed(2);
  const estimatedTotal = +(discounted + estimatedShipping + estimatedTax).toFixed(2);

  const toggleProductInCart = (sku: string) => {
    refreshIdempotency();
    setLineItems((prev) => {
      const existing = prev.find((l) => l.sku === sku);
      if (existing) {
        return prev.map((l) => (l.sku === sku ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...prev, { id: `line-${Date.now()}-${sku}`, sku, quantity: 1 }];
    });
  };

  const updateLineItem = (id: string, patch: Partial<LineItemDraft>) => {
    setLineItems((prev) => prev.map((li) => (li.id === id ? { ...li, ...patch } : li)));
    refreshIdempotency();
  };

  const removeLineItem = (id: string) => {
    setLineItems((prev) => (prev.length > 1 ? prev.filter((li) => li.id !== id) : prev));
    refreshIdempotency();
  };

  const selectedCustomer = customers.find((c) => c.id === effectiveCustomerId);
  const liveAsyncStatus = asyncDetails?.status || asyncAccepted?.status || null;
  const isAsyncTerminal = liveAsyncStatus ? TERMINAL_OR_HOLD_STATES.has(liveAsyncStatus) : false;

  return (
    <div className="space-y-5 animate-page-enter">
      <PageHeader
        title={isCustomer ? "Checkout" : "Create an order"}
        description={
          isStaff
            ? "Select a customer, prepare the shipment and submit the order."
            : demo ? "Confirm shipping details for this demonstration order. No payment is collected."
              : "Confirm your shipping details. This checkout submits an order without collecting payment."
        }
        actions={demo ? (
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
        ) : undefined}
      />

      {!userRole && (
        <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4 flex items-center justify-between gap-4">
          <span className="text-[13px] text-[var(--text-secondary)]">
            Sign in as a Customer or Administrator to place an order.
          </span>
          {onRequireAuth && (
            <Button size="sm" variant="primary" onClick={onRequireAuth}>
              Sign In
            </Button>
          )}
        </div>
      )}

      {/* Visual 5-Step Progress Bar */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-3.5 shadow-[var(--shadow-subtle)]">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {WIZARD_STEPS.map((ws) => {
            const reached = step > ws.id;
            const active = step === ws.id;
            const clickable = ws.id <= 4 || Boolean(orderResult || asyncAccepted);
            return (
              <button
                key={ws.id}
                type="button"
                disabled={!clickable}
                onClick={() => clickable && setStep(ws.id)}
                className={`p-2.5 rounded-[8px] border text-left flex items-center gap-2 transition-colors ${active
                    ? "bg-blue-500/10 border-blue-500/40 text-blue-700 dark:text-blue-300 font-semibold"
                    : reached
                      ? "bg-emerald-500/8 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
                      : "bg-[var(--bg-hover)] border-[var(--border-default)] text-[var(--text-secondary)]"
                  } ${clickable ? "cursor-pointer" : "opacity-60 cursor-not-allowed"}`}
              >
                <span
                  className={`w-6 h-6 rounded-full text-[11px] font-mono font-semibold flex items-center justify-center shrink-0 ${active
                      ? "bg-blue-600 text-white"
                      : reached
                        ? "bg-emerald-600 text-white"
                        : "bg-[var(--bg-subtle)] text-[var(--text-muted)]"
                    }`}
                >
                  {reached ? <Check className="w-3.5 h-3.5" /> : ws.id}
                </span>
                <span className="text-[12px] truncate">{ws.title}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Step 5: Full-Width Live Fulfillment Canvas View */}
      {step === 5 && (orderResult || asyncAccepted) ? (
        <div className="space-y-5">
          <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <OrderConfirmedIllustration className="w-12 h-12 shrink-0" />
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[16px] font-semibold">
                    {orderResult?.order_id || asyncAccepted?.order_id}
                  </span>
                  <StatusBadge
                    status={orderResult?.dispatch_status || liveAsyncStatus || "RECEIVED"}
                  />
                  {asyncAccepted && !isAsyncTerminal && (
                    <Badge tone="info" mono>
                      LIVE TRACKING
                    </Badge>
                  )}
                </div>
                <p className="text-[12px] text-[var(--text-secondary)] mt-0.5">
                  {orderResult?.tracking_id || asyncDetails?.tracking_id
                    ? `Dispatched · Tracking Reference: ${orderResult?.tracking_id || asyncDetails?.tracking_id}`
                    : orderResult?.hold_reason ||
                    asyncDetails?.hold_reason ||
                    "Order received. Open tracking for recorded updates."}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => { setStep(1); refreshIdempotency(); }}>
                Start Another Order
              </Button>
              {onViewOrderDetails && (
                <Button
                  size="sm"
                  variant="primary"
                  rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                  onClick={() =>
                    onViewOrderDetails((orderResult?.order_id || asyncAccepted?.order_id)!)
                  }
                >
                  {isCustomer ? "Track order" : "Inspect workflow"}
                </Button>
              )}
            </div>
          </div>

          {asyncPollError && (
            <div className="px-4 py-2.5 rounded-[8px] border border-amber-500/35 bg-amber-500/10 text-[12px] text-amber-700 dark:text-amber-300 flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                Temporary connection interruption ({asyncPollErrObj instanceof Error ? asyncPollErrObj.message : "Retrying"}). Order remains safely queued.
              </span>
            </div>
          )}

          {isStaff && <FulfillmentCanvas
            orderDetails={asyncDetails || undefined}
            orderState={orderResult || undefined}
            isStaff={isStaff}
            heightClass="h-[360px]"
          />}

          {isStaff && (
            <details className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-4">
              <summary className="cursor-pointer text-[12px] font-semibold text-[var(--accent-primary)]">
                Advanced Technical Execution Details
              </summary>
              <div className="mt-3 text-[12px] font-mono text-[var(--text-secondary)] space-y-1">
                <div>Mode: {execMode === "sync" ? "Synchronous (/api/orders/process)" : "Async 202 (/api/orders)"}</div>
                <div>Idempotency-Key: {idempotencyKey}</div>
                {asyncAccepted?.correlation_id && <div>Correlation-ID: {asyncAccepted.correlation_id}</div>}
              </div>
            </details>
          )}
        </div>
      ) : (
        /* Steps 1-4: Visual Builder + Sticky Order Cart Summary */
        <form onSubmit={handleRunPipeline} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-8 space-y-4">
            {step === 1 && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-4">
                <SectionHeader
                  title="Step 1 · Select Hardware Products"
                  description="Choose one or more catalog SKUs below, or continue directly with your configured order."
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {products.map((p) => {
                    const inCart = lineItems.find((li) => li.sku === p.sku);
                    return (
                      <div
                        key={p.sku}
                        className={`p-3.5 rounded-[9px] border transition-all flex items-start justify-between gap-3 ${inCart
                            ? "border-blue-500 bg-blue-500/5"
                            : "border-[var(--border-default)] hover:border-[var(--border-strong)]"
                          }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-[8px] bg-[var(--bg-hover)] border border-[var(--border-default)] flex items-center justify-center shrink-0">
                            <CategoryProductIllustration category={p.category} className="w-8 h-8" />
                          </div>
                          <div className="min-w-0">
                            <div className="font-mono text-[11px] font-semibold text-blue-600">
                              {p.sku}
                            </div>
                            <div className="text-[13px] font-semibold text-[var(--text-primary)] truncate">
                              {p.name}
                            </div>
                            <div className="text-[12px] font-mono text-[var(--text-secondary)] mt-0.5">
                              ${Number(p.price).toFixed(2)} · {p.stock_quantity} available
                            </div>
                          </div>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant={inCart ? "primary" : "secondary"}
                          leftIcon={<Plus className="w-3.5 h-3.5" />}
                          onClick={() => toggleProductInCart(p.sku)}
                        >
                          {inCart ? `+1 (${inCart.quantity})` : "Add"}
                        </Button>
                      </div>
                    );
                  })}
                </div>
                <div className="flex justify-end pt-2">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                    onClick={() => setStep(2)}
                  >
                    Next: Configure Quantities
                  </Button>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-4">
                <SectionHeader
                  title="Step 2 · Configure Quantities & Customer Account"
                  description="Fine-tune SKU quantities, promotional coupon, and execution preferences."
                />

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
                        {isStaff && c.history_stats ? ` — ${c.history_stats.risk_tier}` : ""}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input
                    label="Customer Account ID"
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
                  <div className="text-[11px] font-mono text-[var(--text-secondary)] bg-[var(--bg-hover)] border border-[var(--border-default)] rounded-[6px] px-3 py-2 flex justify-between">
                    <span>Prior Orders: {selectedCustomer.history_stats.total_orders}</span>
                    <span>Suspicious: {selectedCustomer.history_stats.suspicious_orders}</span>
                    <span>Risk Tier: {selectedCustomer.history_stats.risk_tier}</span>
                  </div>
                )}

                <div className="space-y-2.5">
                  {lineItems.map((line) => {
                    const catalogProd = catalogBySku.get(line.sku);
                    return (
                      <div
                        key={line.id}
                        className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)] flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          {catalogProd ? (
                            <div>
                              <span className="font-mono text-[11px] font-semibold text-blue-600 mr-2">
                                {catalogProd.sku}
                              </span>
                              <span className="text-[13px] font-medium">{catalogProd.name}</span>
                              <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                                ${Number(catalogProd.price).toFixed(2)} each · {catalogProd.stock_quantity} available
                              </div>
                            </div>
                          ) : (
                            <Input
                              label="Custom SKU"
                              value={line.sku}
                              onChange={(e) => updateLineItem(line.id, { sku: e.target.value })}
                              className="font-mono"
                            />
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            aria-label="Decrease quantity"
                            onClick={() =>
                              updateLineItem(line.id, { quantity: Math.max(1, line.quantity - 1) })
                            }
                            className="w-7 h-7 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-8 text-center font-mono text-[13px] font-semibold tabular-nums">
                            {line.quantity}
                          </span>
                          <button
                            type="button"
                            aria-label="Increase quantity"
                            onClick={() =>
                              updateLineItem(line.id, { quantity: line.quantity + 1 })
                            }
                            className="w-7 h-7 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={lineItems.length === 1}
                            onClick={() => removeLineItem(line.id)}
                          >
                            <Trash2 className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Promo / Coupon Code"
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

                <div className="flex justify-between pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => setStep(1)}
                  >
                    Back to Products
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                    onClick={() => setStep(3)}
                  >
                    Next: Shipping Details
                  </Button>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-4">
                <SectionHeader
                  title="Step 3 · Shipping Destination & Billing"
                  description="Confirm delivery destination and carrier method."
                />
                <Input
                  label="Street Address"
                  value={shippingStreet}
                  onChange={(e) => {
                    setShippingStreet(e.target.value);
                    refreshIdempotency();
                  }}
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                    label="Postal Code"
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
                    description="Adds +15 deterministic fraud risk score during verification."
                    checked={billingMismatch}
                    onChange={(e) => {
                      setBillingMismatch(e.target.checked);
                      refreshIdempotency();
                    }}
                  />
                )}
                <div className="flex justify-between pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => setStep(2)}
                  >
                    Back to Quantities
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="primary"
                    rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                    onClick={() => setStep(4)}
                  >
                    Next: Review &amp; Submit
                  </Button>
                </div>
              </div>
            )}

            {step === 4 && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-4">
                <SectionHeader
                  title="Step 4 · Review & Confirm Submission"
                  description="Verify line items, destination, and processing mode before submitting."
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[12px]">
                  <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)] space-y-1">
                    <div className="font-semibold text-[var(--text-primary)]">Shipping To</div>
                    <div className="text-[var(--text-secondary)]">
                      {shippingStreet}, {shippingCity}, {shippingState} {shippingZip}
                    </div>
                  </div>
                  <div className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)] space-y-1.5">
                    <div className="font-semibold text-[var(--text-primary)]">
                      {isStaff ? "Processing Mode" : "Checkout Speed"}
                    </div>
                    <Select
                      value={execMode}
                      onChange={(e) => setExecMode(e.target.value as "sync" | "async")}
                    >
                      <option value="sync">
                        {isStaff ? "Instant Synchronous (/process)" : "Instant Confirmation"}
                      </option>
                      {asyncEnabled && (
                        <option value="async">
                          {isStaff ? "Background Worker Queue (202 Accepted)" : "Standard Background Fulfillment"}
                        </option>
                      )}
                    </Select>
                  </div>
                </div>

                {isStaff && (
                  <details className="p-3 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-hover)] text-[12px]">
                    <summary className="cursor-pointer font-medium text-[var(--accent-primary)]">
                      Expand Technical Guardrails (Idempotency-Key &amp; Payload)
                    </summary>
                    <div className="mt-2 space-y-2">
                      <div className="flex items-center justify-between font-mono text-[11px]">
                        <span>Idempotency-Key: {idempotencyKey}</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          leftIcon={<RefreshCw className="w-3 h-3" />}
                          onClick={refreshIdempotency}
                        >
                          Rotate Key
                        </Button>
                      </div>
                    </div>
                  </details>
                )}

                <div className="flex justify-between pt-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => setStep(3)}
                  >
                    Back to Shipping
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Sticky Interactive Cart & Order Summary */}
          <div className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] p-5 shadow-[var(--shadow-card)] space-y-4 lg:sticky lg:top-20">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border-default)]">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-blue-600" />
                <span className="text-[14px] font-semibold text-[var(--text-primary)]">
                  Order Summary
                </span>
              </div>
              <Badge tone="info" mono>
                {lineItems.reduce((a, b) => a + b.quantity, 0)} ITEM(S)
              </Badge>
            </div>

            <div className="space-y-2 max-h-52 overflow-y-auto">
              {lineItems.map((li) => {
                const p = catalogBySku.get(li.sku);
                return (
                  <div
                    key={li.id}
                    className="flex items-center justify-between gap-2 text-[12px] py-1"
                  >
                    <div className="min-w-0">
                      <div className="font-mono font-semibold text-[var(--text-primary)] truncate">
                        {li.sku}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">Qty {li.quantity}</div>
                    </div>
                    <span className="font-mono font-semibold tabular-nums">
                      ${p ? (Number(p.price) * li.quantity).toFixed(2) : "0.00"}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-[var(--border-default)] space-y-1.5 text-[12px]">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Estimated Subtotal</span>
                <span className="font-mono tabular-nums">${estimatedSubtotal.toFixed(2)}</span>
              </div>
              {estimatedDiscount > 0 && (
                <div className="flex justify-between text-emerald-600">
                  <span>Promo ({couponCode})</span>
                  <span className="font-mono tabular-nums">-${estimatedDiscount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Est. Shipping</span>
                <span className="font-mono tabular-nums">
                  {estimatedShipping === 0 ? "FREE" : `$${estimatedShipping.toFixed(2)}`}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Est. Tax (8%)</span>
                <span className="font-mono tabular-nums">${estimatedTax.toFixed(2)}</span>
              </div>
              <div className="pt-2 border-t border-[var(--border-default)] flex justify-between font-semibold text-[14px]">
                <span>Estimated Total</span>
                <span className="font-mono tabular-nums">${estimatedTotal.toFixed(2)}</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Duplicate submission protection active</span>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-[7px] border border-red-500/30 bg-red-500/10 text-[12px] text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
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
              {execMode === "sync" ? "Place & Track Order" : "Submit Async Order"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
};
