import React from "react";
import { AlertCircle, CheckCircle2, Clock, Loader2, MinusCircle, ShieldAlert } from "lucide-react";
import type { OrderState } from "../types";
import { StatusBadge } from "./ui";

interface PipelineStepperProps {
  orderState: OrderState | null;
  isProcessing: boolean;
}

type StepStatus = "idle" | "active" | "success" | "held" | "error" | "skipped" | "pending";

export const PipelineStepper: React.FC<PipelineStepperProps> = ({ orderState, isProcessing }) => {
  const getDuration = (agentName: string): number => {
    if (!orderState) return 0;
    const found = orderState.agent_execution_logs.find((l) => l.agent_name === agentName);
    return found ? found.execution_time_ms : 0;
  };

  const resolveValidation = (): StepStatus => {
    if (!orderState) return isProcessing ? "active" : "idle";
    if (orderState.validation_status === "PASSED") return "success";
    if (orderState.validation_status === "FAILED") return "error";
    return isProcessing ? "active" : "pending";
  };

  const resolveInventory = (): StepStatus => {
    if (!orderState) return "idle";
    if (orderState.inventory_status === "RESERVED") return "success";
    if (orderState.inventory_status === "SKIPPED") return "skipped";
    if (
      ["INSUFFICIENT_STOCK", "SUBSTITUTE_RECOMMENDED", "BACKORDER_PROPOSED"].includes(
        orderState.inventory_status,
      )
    ) {
      return "held";
    }
    return isProcessing ? "active" : "pending";
  };

  const resolveFraud = (): StepStatus => {
    if (!orderState) return "idle";
    if (orderState.fraud_status === "LOW_RISK" || orderState.fraud_status === "MEDIUM_RISK") {
      return "success";
    }
    if (orderState.fraud_status === "HIGH_RISK_HELD") return "held";
    if (orderState.fraud_status === "SKIPPED") return "skipped";
    return isProcessing ? "active" : "pending";
  };

  const resolvePricing = (): StepStatus => {
    if (!orderState) return "idle";
    if (orderState.pricing_status === "CALCULATED") return "success";
    if (orderState.pricing_status === "SKIPPED") return "skipped";
    if (orderState.pricing_status === "FAILED") return "error";
    return isProcessing ? "active" : "pending";
  };

  const resolveDispatch = (): StepStatus => {
    if (!orderState) return "idle";
    if (orderState.dispatch_status === "DISPATCHED") return "success";
    if (orderState.dispatch_status === "HELD") return "held";
    if (["FAILED", "REJECTED_DUPLICATE"].includes(orderState.dispatch_status)) return "error";
    return isProcessing ? "active" : "pending";
  };

  const steps = [
    {
      name: "1. Validation",
      detail: "Schema & SKU resolution",
      status: resolveValidation(),
      ms: getDuration("ValidationAgent"),
    },
    {
      name: "2. Inventory",
      detail: "Atomic stock lock",
      status: resolveInventory(),
      ms: getDuration("InventoryAgent"),
    },
    {
      name: "3. Fraud Check",
      detail: "Deterministic risk score",
      status: resolveFraud(),
      ms: getDuration("FraudCheckAgent"),
    },
    {
      name: "4. Pricing",
      detail: "Decimal tax & discounts",
      status: resolvePricing(),
      ms: getDuration("PricingAgent"),
    },
    {
      name: "5. Dispatch",
      detail: "Shipment & stock commit",
      status: resolveDispatch(),
      ms: getDuration("DispatchCoordinator"),
    },
  ];

  const renderIcon = (status: StepStatus) => {
    switch (status) {
      case "success":
        return <CheckCircle2 className="w-4 h-4 text-[var(--status-success)] shrink-0" />;
      case "error":
        return <AlertCircle className="w-4 h-4 text-[var(--status-error)] shrink-0" />;
      case "held":
        return <ShieldAlert className="w-4 h-4 text-[var(--status-warning)] shrink-0" />;
      case "active":
        return <Loader2 className="w-4 h-4 text-[var(--accent-primary)] animate-spin shrink-0" />;
      case "skipped":
        return <MinusCircle className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
      default:
        return <Clock className="w-4 h-4 text-[var(--text-muted)] shrink-0" />;
    }
  };

  return (
    <div className="bg-[var(--bg-surface)] border border-[var(--border-default)] rounded-[6px] p-4 shadow-[var(--shadow-subtle)]">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[12px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
          Pipeline Stage Progression
        </span>
        {orderState && <StatusBadge status={orderState.dispatch_status} />}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
        {steps.map((step) => {
          const border =
            step.status === "success"
              ? "border-[var(--status-success-border)] bg-[var(--status-success-bg)]/50"
              : step.status === "error"
              ? "border-[var(--status-error-border)] bg-[var(--status-error-bg)]/50"
              : step.status === "held"
              ? "border-[var(--status-warning-border)] bg-[var(--status-warning-bg)]/50"
              : step.status === "active"
              ? "border-[var(--accent-primary)] bg-[var(--accent-tint)]"
              : "border-[var(--border-default)] bg-[var(--bg-hover)]";

          return (
            <div key={step.name} className={`border rounded-[6px] p-2.5 ${border}`}>
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[12px] font-semibold text-[var(--text-primary)] truncate">
                  {step.name}
                </span>
                {renderIcon(step.status)}
              </div>
              <div className="text-[11px] text-[var(--text-secondary)] mt-0.5 truncate">
                {step.detail}
              </div>
              <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                {step.ms > 0 ? `${step.ms} ms` : step.status.toUpperCase()}
              </div>
            </div>
          );
        })}
      </div>

      {orderState?.hold_reason && (
        <div className="mt-3 px-3 py-2 rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[12px] text-[var(--text-primary)]">
          <span className="font-semibold text-[var(--status-warning)] mr-1.5">Hold Reason:</span>
          {orderState.hold_reason}
        </div>
      )}
    </div>
  );
};
