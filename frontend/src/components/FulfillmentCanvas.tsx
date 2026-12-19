import React, { useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import {
  AlertTriangle,
  BellRing,
  Boxes,
  Calculator,
  CheckCircle2,
  Clock,
  FileCheck2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Truck,
  XCircle,
} from "lucide-react";
import type { FullOrderDetails, OrderState } from "../types";
import { Badge, StatusBadge } from "./ui";

type VisualStageState = "completed" | "active" | "pending" | "held" | "failed" | "retrying";

interface StageModel {
  id: string;
  label: string;
  customerLabel: string;
  categoryColor: string;
  iconKey: string;
  state: VisualStageState;
  statusLabel: string;
  durationMs: number | null;
  summary: string;
  timestamp: string | null;
  technicalDetails?: unknown;
  warnings?: string[];
}

interface StageNodeData extends Record<string, unknown> {
  stage: StageModel;
  selected: boolean;
  isStaff: boolean;
}

const ICON_MAP: Record<string, React.ComponentType<{ className?: string }>> = {
  validation: FileCheck2,
  inventory: Boxes,
  fraud: ShieldCheck,
  fraud_hold: ShieldAlert,
  pricing: Calculator,
  dispatch: Truck,
  notification: BellRing,
  retry: RotateCcw,
};

const COLOR_STYLES: Record<string, { bg: string; text: string; ring: string }> = {
  blue: { bg: "bg-blue-500/12", text: "text-blue-600 dark:text-blue-400", ring: "border-blue-500/35" },
  teal: { bg: "bg-teal-500/12", text: "text-teal-600 dark:text-teal-400", ring: "border-teal-500/35" },
  amber: { bg: "bg-amber-500/12", text: "text-amber-600 dark:text-amber-400", ring: "border-amber-500/35" },
  purple: { bg: "bg-purple-500/12", text: "text-purple-600 dark:text-purple-400", ring: "border-purple-500/35" },
  emerald: { bg: "bg-emerald-500/12", text: "text-emerald-600 dark:text-emerald-400", ring: "border-emerald-500/35" },
  indigo: { bg: "bg-indigo-500/12", text: "text-indigo-600 dark:text-indigo-400", ring: "border-indigo-500/35" },
  red: { bg: "bg-red-500/12", text: "text-red-600 dark:text-red-400", ring: "border-red-500/35" },
};

const StageFlowNode: React.FC<NodeProps> = ({ data }) => {
  const { stage, selected, isStaff } = data as StageNodeData;
  const Icon = ICON_MAP[stage.iconKey] || FileCheck2;
  const palette = COLOR_STYLES[stage.categoryColor] || COLOR_STYLES.blue;

  const stateBorder =
    stage.state === "completed"
      ? "border-emerald-500/50"
      : stage.state === "active"
        ? "border-blue-600 ring-2 ring-blue-500/25"
        : stage.state === "held" || stage.state === "retrying"
          ? "border-amber-500/70"
          : stage.state === "failed"
            ? "border-red-500/70"
            : "border-[var(--border-default)] opacity-75";

  return (
    <div
      className={`w-[218px] rounded-[10px] bg-[var(--bg-surface)] border p-3 transition-shadow cursor-pointer shadow-[var(--shadow-card)] ${stateBorder} ${
        selected ? "ring-2 ring-[var(--accent-indigo)]" : ""
      }`}
    >
      <Handle type="target" position={Position.Left} className="!w-2 !h-2 !bg-slate-400" />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className={`w-8 h-8 rounded-[8px] flex items-center justify-center shrink-0 ${palette.bg} ${palette.text}`}>
            <Icon className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-[var(--text-primary)] truncate">
              {isStaff ? stage.label : stage.customerLabel}
            </div>
            <div className="text-[10px] font-mono text-[var(--text-muted)]">
              {stage.durationMs !== null ? `${stage.durationMs} ms` : "Milestone"}
            </div>
          </div>
        </div>

        {stage.state === "completed" ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
        ) : stage.state === "active" || stage.state === "retrying" ? (
          <Clock className="w-4 h-4 text-blue-600 animate-pulse shrink-0" />
        ) : stage.state === "held" ? (
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
        ) : stage.state === "failed" ? (
          <XCircle className="w-4 h-4 text-red-600 shrink-0" />
        ) : null}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-1.5">
        <StatusBadge status={stage.statusLabel} />
      </div>
      <p className="mt-1.5 text-[11px] text-[var(--text-secondary)] line-clamp-2 leading-snug">
        {stage.summary}
      </p>
      <Handle type="source" position={Position.Right} className="!w-2 !h-2 !bg-slate-400" />
      <Handle id="branch" type="source" position={Position.Bottom} className="!w-2 !h-2 !bg-amber-500" />
    </div>
  );
};

const NODE_TYPES = { stageNode: StageFlowNode };

function deriveFromFullOrderDetails(
  details: FullOrderDetails,
  isStaff: boolean,
): StageModel[] {
  const events = details.events || [];
  const logs = details.agent_logs || [];
  const findLog = (name: string) => logs.find((l) => l.agent_name === name);
  const findEvent = (toStatuses: string[]) =>
    [...events].reverse().find((e) => toStatuses.includes(e.to_status));

  const status = details.status;
  const valEv = findEvent(["VALIDATED", "FAILED_VALIDATION"]);
  const invEv = findEvent(["RESERVED", "OUT_OF_STOCK"]);
  const fraudEv = findEvent(["FRAUD_CHECKED", "HELD", "HELD_FOR_REVIEW", "REJECTED_FRAUD"]);
  const priceEv = findEvent(["PRICED"]);
  const dispEv = findEvent(["DISPATCHED"]);

  const valLog = findLog("ValidationAgent");
  const invLog = findLog("InventoryAgent");
  const fraudLog = findLog("FraudCheckAgent");
  const priceLog = findLog("PricingAgent");
  const dispLog = findLog("DispatchCoordinator");

  const stages: StageModel[] = [
    {
      id: "validation",
      label: "1. Validation",
      customerLabel: "1. Order Check",
      categoryColor: "blue",
      iconKey: "validation",
      state:
        status === "FAILED_VALIDATION"
          ? "failed"
          : valEv || valLog || status !== "RECEIVED"
            ? "completed"
            : "active",
      statusLabel:
        status === "FAILED_VALIDATION"
          ? "FAILED"
          : valEv || valLog || status !== "RECEIVED"
            ? "PASSED"
            : "PROCESSING",
      durationMs: valLog ? valLog.execution_time_ms : null,
      summary:
        valLog?.message ||
        valEv?.reason ||
        (status === "RECEIVED"
          ? "Queued for structural & catalog verification"
          : "Order schema and SKUs verified"),
      timestamp: valLog?.created_at || valEv?.created_at || details.created_at,
      technicalDetails: isStaff ? valLog?.details || { stage: "ValidationAgent" } : undefined,
    },
    {
      id: "inventory",
      label: "2. Inventory Lock",
      customerLabel: "2. Stock Check",
      categoryColor: "teal",
      iconKey: "inventory",
      state:
        status === "OUT_OF_STOCK"
          ? "failed"
          : status === "FAILED_VALIDATION"
            ? "pending"
            : invEv || invLog || ["RESERVED", "FRAUD_CHECKED", "PRICED", "DISPATCHED", "HELD", "HELD_FOR_REVIEW"].includes(status)
              ? "completed"
              : valEv
                ? "active"
                : "pending",
      statusLabel:
        status === "OUT_OF_STOCK"
          ? "OUT_OF_STOCK"
          : invEv || invLog || ["RESERVED", "FRAUD_CHECKED", "PRICED", "DISPATCHED", "HELD", "HELD_FOR_REVIEW"].includes(status)
            ? "RESERVED"
            : "PENDING",
      durationMs: invLog ? invLog.execution_time_ms : null,
      summary:
        invLog?.message ||
        invEv?.reason ||
        (status === "OUT_OF_STOCK"
          ? details.hold_reason || "Insufficient inventory available"
          : `${details.items.length} line item(s) checked against stock`),
      timestamp: invLog?.created_at || invEv?.created_at || null,
      technicalDetails: isStaff ? invLog?.details || { items: details.items } : undefined,
    },
    {
      id: "fraud",
      label: "3. Fraud Screening",
      customerLabel: "3. Security Check",
      categoryColor:
        status === "HELD" || status === "HELD_FOR_REVIEW" || status === "REJECTED_FRAUD"
          ? "amber"
          : "purple",
      iconKey: "fraud",
      state:
        status === "REJECTED_FRAUD"
          ? "failed"
          : status === "HELD" || status === "HELD_FOR_REVIEW"
            ? "held"
            : ["FRAUD_CHECKED", "PRICED", "DISPATCHED"].includes(status) || fraudLog?.status === "SUCCESS"
              ? "completed"
              : status === "RESERVED"
                ? "active"
                : "pending",
      statusLabel:
        status === "HELD" || status === "HELD_FOR_REVIEW" || status === "REJECTED_FRAUD"
          ? status
          : ["FRAUD_CHECKED", "PRICED", "DISPATCHED"].includes(status)
            ? "PASSED"
            : "PENDING",
      durationMs: fraudLog ? fraudLog.execution_time_ms : null,
      summary: isStaff
        ? fraudLog?.message ||
          (details.fraud_score ? `Risk score ${details.fraud_score}/100` : fraudEv?.reason || "Deterministic risk evaluation")
        : status === "HELD" || status === "HELD_FOR_REVIEW"
          ? "Order queued for standard verification review"
          : ["FRAUD_CHECKED", "PRICED", "DISPATCHED"].includes(status)
            ? "Security verification cleared"
            : "Awaiting verification step",
      timestamp: fraudLog?.created_at || fraudEv?.created_at || null,
      technicalDetails: isStaff ? details.fraud_reviews : undefined,
      warnings: details.hold_reason && ["HELD", "HELD_FOR_REVIEW", "REJECTED_FRAUD"].includes(status) ? [details.hold_reason] : undefined,
    },
    {
      id: "pricing",
      label: "4. Pricing Engine",
      customerLabel: "4. Order Total",
      categoryColor: "purple",
      iconKey: "pricing",
      state:
        ["PRICED", "DISPATCHED"].includes(status) || priceEv || priceLog
          ? "completed"
          : status === "FRAUD_CHECKED"
            ? "active"
            : "pending",
      statusLabel: ["PRICED", "DISPATCHED"].includes(status) || priceEv ? "PRICED" : "PENDING",
      durationMs: priceLog ? priceLog.execution_time_ms : null,
      summary:
        priceLog?.message ||
        priceEv?.reason ||
        (Number(details.total_amount || 0) > 0
          ? `Payable total $${Number(details.total_amount).toFixed(2)}`
          : "Decimal tax, coupon & freight calculation"),
      timestamp: priceLog?.created_at || priceEv?.created_at || null,
      technicalDetails: isStaff
        ? {
            subtotal: details.subtotal,
            discount_amount: details.discount_amount,
            tax_amount: details.tax_amount,
            shipping_cost: details.shipping_cost,
            total_amount: details.total_amount,
          }
        : undefined,
    },
    {
      id: "dispatch",
      label: "5. Dispatch",
      customerLabel: "5. Shipment Dispatch",
      categoryColor: "emerald",
      iconKey: "dispatch",
      state:
        status === "DISPATCHED"
          ? "completed"
          : status === "RETRYING"
            ? "retrying"
            : ["FAILED", "DEAD_LETTER"].includes(status)
              ? "failed"
              : status === "PRICED"
                ? "active"
                : "pending",
      statusLabel:
        status === "DISPATCHED"
          ? "DISPATCHED"
          : status === "RETRYING" || status === "DEAD_LETTER" || status === "FAILED"
            ? status
            : "PENDING",
      durationMs: dispLog ? dispLog.execution_time_ms : null,
      summary:
        details.shipment?.tracking_id
          ? `${details.shipment.carrier} · ${details.shipment.tracking_id}`
          : dispLog?.message || dispEv?.reason || "Carrier assignment & tracking allocation",
      timestamp: dispLog?.created_at || dispEv?.created_at || null,
      technicalDetails: isStaff ? details.shipment || undefined : undefined,
    },
    {
      id: "notification",
      label: "6. Notification",
      customerLabel: "6. Customer Notice",
      categoryColor: "indigo",
      iconKey: "notification",
      state:
        details.notification_draft && ["DISPATCHED", "HELD", "HELD_FOR_REVIEW", "OUT_OF_STOCK", "REJECTED_FRAUD", "CANCELLED"].includes(status)
          ? "completed"
          : "pending",
      statusLabel:
        details.notification_draft && status === "DISPATCHED"
          ? "DELIVERED"
          : details.notification_draft
            ? details.notification_draft.status
            : "PENDING",
      durationMs: null,
      summary: details.notification_draft?.subject || "Transactional outbox notice",
      timestamp: details.notification_draft?.created_at || null,
    },
  ];

  // Add exception/escalation branch nodes when active or persisted in history
  if (["HELD", "HELD_FOR_REVIEW", "REJECTED_FRAUD"].includes(status)) {
    stages.push({
      id: "fraud_hold",
      label: "Fraud Review Branch",
      customerLabel: "Verification Hold",
      categoryColor: status === "REJECTED_FRAUD" ? "red" : "amber",
      iconKey: "fraud_hold",
      state: status === "REJECTED_FRAUD" ? "failed" : "held",
      statusLabel: status,
      durationMs: null,
      summary: isStaff
        ? details.hold_reason || "Stock released pending compliance auditor approval"
        : "Order paused pending verification confirmation",
      timestamp: fraudEv?.created_at || null,
    });
  }

  if ((details.retry_count || 0) > 0 || ["RETRYING", "DEAD_LETTER", "FAILED"].includes(status)) {
    stages.push({
      id: "retry",
      label: "Retry & Recovery",
      customerLabel: "Processing Recovery",
      categoryColor: status === "RETRYING" ? "amber" : "red",
      iconKey: "retry",
      state: status === "RETRYING" ? "retrying" : "failed",
      statusLabel: status === "RETRYING" ? "RETRYING" : status,
      durationMs: null,
      summary: `${details.retry_count || 0} retry attempt(s) recorded · ${details.hold_reason || "Recovery state"}`,
      timestamp: null,
    });
  }

  return stages;
}

function deriveFromOrderState(os: OrderState, isStaff: boolean): StageModel[] {
  const findLog = (name: string) => os.agent_execution_logs.find((l) => l.agent_name === name);
  const vLog = findLog("ValidationAgent");
  const iLog = findLog("InventoryAgent");
  const fLog = findLog("FraudCheckAgent");
  const pLog = findLog("PricingAgent");
  const dLog = findLog("DispatchCoordinator");

  const stages: StageModel[] = [
    {
      id: "validation",
      label: "1. Validation",
      customerLabel: "1. Order Check",
      categoryColor: "blue",
      iconKey: "validation",
      state: os.validation_status === "FAILED" ? "failed" : "completed",
      statusLabel: os.validation_status,
      durationMs: vLog?.execution_time_ms ?? null,
      summary: vLog?.message || `Validation ${os.validation_status}`,
      timestamp: vLog?.timestamp || null,
      technicalDetails: isStaff ? vLog?.details : undefined,
    },
    {
      id: "inventory",
      label: "2. Inventory Lock",
      customerLabel: "2. Stock Check",
      categoryColor: "teal",
      iconKey: "inventory",
      state:
        os.inventory_status === "OUT_OF_STOCK"
          ? "failed"
          : os.inventory_status === "RESERVED" || os.inventory_status === "COMMITTED"
            ? "completed"
            : "pending",
      statusLabel: os.inventory_status,
      durationMs: iLog?.execution_time_ms ?? null,
      summary: iLog?.message || `Inventory ${os.inventory_status}`,
      timestamp: iLog?.timestamp || null,
      technicalDetails: isStaff ? iLog?.details : undefined,
    },
    {
      id: "fraud",
      label: "3. Fraud Screening",
      customerLabel: "3. Security Check",
      categoryColor: os.fraud_status.includes("HIGH") ? "amber" : "purple",
      iconKey: "fraud",
      state:
        os.fraud_status.includes("HELD") || os.dispatch_status === "HELD"
          ? "held"
          : os.fraud_status === "PASSED" || os.fraud_status === "LOW_RISK"
            ? "completed"
            : "pending",
      statusLabel: os.fraud_status,
      durationMs: fLog?.execution_time_ms ?? null,
      summary: isStaff ? fLog?.message || `Score ${os.fraud_score}/100` : "Security verification check",
      timestamp: fLog?.timestamp || null,
      technicalDetails: isStaff ? { fraud_score: os.fraud_score, factors: os.fraud_risk_factors } : undefined,
    },
    {
      id: "pricing",
      label: "4. Pricing Engine",
      customerLabel: "4. Order Total",
      categoryColor: "purple",
      iconKey: "pricing",
      state: os.pricing_status === "PRICED" || os.pricing_status === "CALCULATED" ? "completed" : "pending",
      statusLabel: os.pricing_status,
      durationMs: pLog?.execution_time_ms ?? null,
      summary: pLog?.message || `Payable $${Number(os.final_amount || 0).toFixed(2)}`,
      timestamp: pLog?.timestamp || null,
      technicalDetails: isStaff ? { subtotal: os.subtotal, tax: os.tax_amount, total: os.final_amount } : undefined,
    },
    {
      id: "dispatch",
      label: "5. Dispatch",
      customerLabel: "5. Shipment Dispatch",
      categoryColor: "emerald",
      iconKey: "dispatch",
      state:
        os.dispatch_status === "DISPATCHED"
          ? "completed"
          : os.dispatch_status === "HELD"
            ? "held"
            : "pending",
      statusLabel: os.dispatch_status,
      durationMs: dLog?.execution_time_ms ?? null,
      summary: os.tracking_id ? `${os.carrier || "Carrier"} · ${os.tracking_id}` : os.hold_reason || os.dispatch_status,
      timestamp: dLog?.timestamp || null,
    },
    {
      id: "notification",
      label: "6. Notification",
      customerLabel: "6. Customer Notice",
      categoryColor: "indigo",
      iconKey: "notification",
      state: os.customer_notification_draft ? "completed" : "pending",
      statusLabel: os.customer_notification_draft?.status || "PENDING",
      durationMs: null,
      summary: os.customer_notification_draft?.subject || "Order update queued",
      timestamp: os.customer_notification_draft?.created_at || null,
    },
  ];

  if (os.dispatch_status === "HELD") {
    stages.push({
      id: "fraud_hold",
      label: "Fraud Review Branch",
      customerLabel: "Verification Hold",
      categoryColor: "amber",
      iconKey: "fraud_hold",
      state: "held",
      statusLabel: "HELD",
      durationMs: null,
      summary: isStaff ? os.hold_reason || "Escalated for auditor verification" : "Verification pending",
      timestamp: null,
    });
  }
  return stages;
}

interface FulfillmentCanvasProps {
  orderDetails?: FullOrderDetails | null;
  orderState?: OrderState | null;
  isStaff?: boolean;
  heightClass?: string;
}

export const FulfillmentCanvas: React.FC<FulfillmentCanvasProps> = ({
  orderDetails,
  orderState,
  isStaff = true,
  heightClass = "h-[360px]",
}) => {
  const stages = useMemo(() => {
    if (orderDetails) return deriveFromFullOrderDetails(orderDetails, isStaff);
    if (orderState) return deriveFromOrderState(orderState, isStaff);
    return deriveFromFullOrderDetails(
      {
        order_id: "PREVIEW",
        customer_id: "CUST-001",
        status: "RECEIVED",
        shipping_address: "",
        payment_method: "CREDIT_CARD",
        subtotal: 0,
        discount_amount: 0,
        tax_amount: 0,
        shipping_cost: 0,
        total_amount: 0,
        fraud_score: 0,
        created_at: "",
        items: [],
        agent_logs: [],
        fraud_reviews: [],
      },
      isStaff,
    );
  }, [orderDetails, orderState, isStaff]);

  const [selectedStageId, setSelectedStageId] = useState<string>("validation");

  const nodes = useMemo<Node[]>(() => {
    const positions: Record<string, { x: number; y: number }> = {
      validation: { x: 20, y: 40 },
      inventory: { x: 270, y: 40 },
      fraud: { x: 520, y: 40 },
      pricing: { x: 770, y: 40 },
      dispatch: { x: 1020, y: 40 },
      notification: { x: 1270, y: 40 },
      fraud_hold: { x: 520, y: 195 },
      retry: { x: 1020, y: 195 },
    };
    return stages.map((st) => ({
      id: st.id,
      type: "stageNode",
      position: positions[st.id] || { x: 20, y: 200 },
      data: {
        stage: st,
        selected: selectedStageId === st.id,
        isStaff,
      },
    }));
  }, [stages, selectedStageId, isStaff]);

  const edges = useMemo<Edge[]>(() => {
    const stageMap = new Map(stages.map((s) => [s.id, s]));
    const mainPairs: Array<[string, string]> = [
      ["validation", "inventory"],
      ["inventory", "fraud"],
      ["fraud", "pricing"],
      ["pricing", "dispatch"],
      ["dispatch", "notification"],
    ];

    const list: Edge[] = mainPairs.map(([src, dst]) => {
      const targetStage = stageMap.get(dst);
      const sourceStage = stageMap.get(src);
      const animated = targetStage?.state === "active" || sourceStage?.state === "active";
      const completed =
        sourceStage?.state === "completed" &&
        (targetStage?.state === "completed" || targetStage?.state === "active");
      return {
        id: `${src}-${dst}`,
        source: src,
        target: dst,
        animated,
        markerEnd: { type: MarkerType.ArrowClosed, color: completed ? "#059669" : "#64748B" },
        style: {
          stroke: completed ? "#059669" : animated ? "#2563EB" : "#94A3B8",
          strokeWidth: completed || animated ? 2.2 : 1.5,
        },
      };
    });

    if (stageMap.has("fraud_hold")) {
      list.push({
        id: "fraud-fraud_hold",
        source: "fraud",
        sourceHandle: "branch",
        target: "fraud_hold",
        animated: stageMap.get("fraud_hold")?.state === "held",
        label: "Hold Branch",
        markerEnd: { type: MarkerType.ArrowClosed, color: "#D97706" },
        style: { stroke: "#D97706", strokeWidth: 2, strokeDasharray: "5 3" },
      });
    }

    if (stageMap.has("retry")) {
      list.push({
        id: "dispatch-retry",
        source: "dispatch",
        sourceHandle: "branch",
        target: "retry",
        animated: stageMap.get("retry")?.state === "retrying",
        label: "Recovery Branch",
        markerEnd: { type: MarkerType.ArrowClosed, color: "#DC2626" },
        style: { stroke: "#DC2626", strokeWidth: 2, strokeDasharray: "5 3" },
      });
    }

    return list;
  }, [stages]);

  const activeStage = stages.find((s) => s.id === selectedStageId) || stages[0];
  const hasRealAgentLogs = Boolean(
    (orderDetails?.agent_logs && orderDetails.agent_logs.length > 0) ||
      (orderState?.agent_execution_logs && orderState.agent_execution_logs.length > 0),
  );

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[10px] overflow-hidden shadow-[var(--shadow-card)]">
      <div className="px-4 py-3 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-hover)]">
        <div>
          <div className="text-[13px] font-semibold text-[var(--text-primary)]">
            Interactive Fulfillment Workflow Canvas
          </div>
          <div className="text-[11px] text-[var(--text-secondary)]">
            {hasRealAgentLogs
              ? "Driven by persisted multi-agent execution logs & state transitions. Click any stage to inspect."
              : "Driven by persisted order_events state transitions (stage sub-timings available to staff after completion)."}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <Badge tone="success" mono>
            COMPLETED
          </Badge>
          <Badge tone="info" mono>
            ACTIVE
          </Badge>
          <Badge tone="warning" mono>
            HELD / RETRY
          </Badge>
        </div>
      </div>

      <div className={`${heightClass} w-full bg-[var(--bg-app)]`}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          nodesDraggable={false}
          nodesConnectable={false}
          onNodeClick={(_, node) => setSelectedStageId(node.id)}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={18} size={1} color="var(--border-default)" />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>

      {/* Clickable Stage Details Inspector */}
      {activeStage && (
        <div className="p-4 border-t border-[var(--border-default)] bg-[var(--bg-surface)] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                Stage Inspector: {isStaff ? activeStage.label : activeStage.customerLabel}
              </span>
              <StatusBadge status={activeStage.statusLabel} />
            </div>
            <div className="flex items-center gap-3 text-[11px] font-mono text-[var(--text-muted)]">
              {activeStage.durationMs !== null && (
                <span>Execution: {activeStage.durationMs} ms</span>
              )}
              {activeStage.timestamp && (
                <span>At: {new Date(activeStage.timestamp).toLocaleString()}</span>
              )}
            </div>
          </div>

          <p className="text-[12px] text-[var(--text-secondary)]">{activeStage.summary}</p>

          {activeStage.warnings && activeStage.warnings.length > 0 && (
            <div className="p-2.5 rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[12px] text-[var(--status-warning)]">
              {activeStage.warnings.join(" ")}
            </div>
          )}

          {isStaff && activeStage.technicalDetails !== undefined && (
            <details className="text-[12px]">
              <summary className="cursor-pointer font-medium text-[var(--accent-primary)] hover:underline">
                Sanitized Execution Payload
              </summary>
              <pre className="mt-2 p-2.5 rounded-[6px] bg-[var(--bg-hover)] border border-[var(--border-default)] font-mono text-[11px] overflow-x-auto text-[var(--text-primary)]">
                {JSON.stringify(activeStage.technicalDetails, null, 2)}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
};
